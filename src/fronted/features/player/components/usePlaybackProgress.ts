import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';

import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayer, type SeekRequest } from '@/fronted/features/player/playerStore';

/** 提交进度跳转后短暂保留目标值（毫秒），避免底层尚未 seek 到位时回跳旧播放位置。 */
const COMMIT_HOLD_MS = 500;

/** 控制条滑块需屏蔽的方向键集合：全部交还给播放器全局快捷键处理切句与播放控制。 */
const BLOCKED_SLIDER_ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/**
 * usePlaybackProgress Hook 的入参配置。
 */
export interface UsePlaybackProgressOptions {
    /** 指针提交目标播放时间时触发（毫秒/秒语义由上层决定，此处为秒）。 */
    onCommit: (time: number) => void;
    /** 指针拖拽滑动过程中实时触发（可选）。 */
    onScrubChange?: (time: number) => void;
}

/**
 * 透传给 Radix Slider 的进度控制属性集合。
 */
export interface PlaybackProgressSliderProps {
    /** 按下指针时标记进入真实拖拽态。 */
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
    /** 释放指针时结束拖拽并移出滑块焦点。 */
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => void;
    /** 指针中断时结束拖拽并移出滑块焦点。 */
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void;
    /** 失去指针捕获时兜底结束拖拽并移出滑块焦点。 */
    onLostPointerCapture: (event: React.PointerEvent<HTMLElement>) => void;
    /** 屏蔽方向键对滑块的步进，避免劫持播放器全局快捷键。 */
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
    /** 仅在真实指针拖拽过程中更新预览时间。 */
    onValueChange: (value: number[]) => void;
    /** 提交跳转时间并短暂保留，防止视频尚未定位完成前进度条抖回旧值。 */
    onValueCommit: (value: number[]) => void;
}

/**
 * usePlaybackProgress Hook 的返回值。
 */
export interface UsePlaybackProgressResult {
    /** 当前应渲染的播放时间（秒）：拖拽预览优先，其次提交保持期，否则跟随实时播放进度。 */
    displayValue: number;
    /** 需直接展开到控制条 Slider 上的事件属性。 */
    sliderProps: PlaybackProgressSliderProps;
}

/**
 * 屏蔽方向键在滑块上的默认步进行为。
 *
 * 利用 Radix Slider 的 `composeEventHandlers` 机制：当外层 `onKeyDown` 调用 `preventDefault()` 时，
 * Radix 内部跳过 `onStepKeyDown`；同时原生 `keydown` 事件继续冒泡到 `document`，
 * 保证播放器全局快捷键（上一句/下一句、播放/暂停等）正常响应。
 *
 * @param event React 键盘事件
 */
export function preventSliderArrowKeys(event: React.KeyboardEvent): void {
    if (BLOCKED_SLIDER_ARROW_KEYS.has(event.key)) {
        event.preventDefault();
    }
}

/**
 * 将当前焦点从滑块容器内移除，避免控制条隐藏后焦点残留在滑块拇指上。
 *
 * @param container 滑块根容器元素
 */
export function blurSliderElement(container: HTMLElement | null): void {
    if (!container) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && container.contains(active)) {
        active.blur();
    }
}

/**
 * 管理播放器控制条进度滑块的展示值、真实指针拖拽态与提交保持窗口。
 *
 * 将拖拽态与 Radix `onValueChange`/`onValueCommit` 解耦，改为由真实指针生命周期驱动，
 * 避免键盘步进、拖回原点或指针中断导致进度条锁死不更新。
 *
 * @param options 提交与拖拽回调配置
 * @returns 派生后的当前展示时间与需透传给 Slider 的事件属性
 */
export function usePlaybackProgress({
    onCommit,
    onScrubChange,
}: UsePlaybackProgressOptions): UsePlaybackProgressResult {
    const { playTime, seekTime } = usePlayerState(
        (state) => ({
            playTime: state.internal.exactPlayTime,
            seekTime: state.seekTime,
        }),
        shallow
    );

    const [dragValue, setDragValue] = useState<number | null>(null);
    const [pendingCommit, setPendingCommit] = useState<{ value: number; seekTime: SeekRequest } | null>(null);

    const isPointerDraggingRef = useRef(false);
    const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const onCommitRef = useRef(onCommit);
    const onScrubChangeRef = useRef(onScrubChange);

    useEffect(() => {
        onCommitRef.current = onCommit;
        onScrubChangeRef.current = onScrubChange;
    }, [onCommit, onScrubChange]);

    const clearCommitTimer = useCallback(() => {
        if (commitTimerRef.current !== null) {
            clearTimeout(commitTimerRef.current);
            commitTimerRef.current = null;
        }
    }, []);

    useEffect(() => clearCommitTimer, [clearCommitTimer]);

    const finishPointerDrag = useCallback((container: HTMLElement | null) => {
        if (isPointerDraggingRef.current) {
            isPointerDraggingRef.current = false;
            setDragValue(null);
        }
        blurSliderElement(container);
    }, []);

    const onPointerDown = useCallback(() => {
        isPointerDraggingRef.current = true;
        clearCommitTimer();
        setPendingCommit(null);
    }, [clearCommitTimer]);

    const onPointerUp = useCallback((event: React.PointerEvent<HTMLElement>) => {
        finishPointerDrag(event.currentTarget);
    }, [finishPointerDrag]);

    const onPointerCancel = useCallback((event: React.PointerEvent<HTMLElement>) => {
        finishPointerDrag(event.currentTarget);
    }, [finishPointerDrag]);

    const onLostPointerCapture = useCallback((event: React.PointerEvent<HTMLElement>) => {
        finishPointerDrag(event.currentTarget);
    }, [finishPointerDrag]);

    const onValueChange = useCallback((value: number[]) => {
        if (!isPointerDraggingRef.current) {
            return;
        }
        const [next] = value;
        setDragValue(next);
        onScrubChangeRef.current?.(next);
    }, []);

    const onValueCommit = useCallback((value: number[]) => {
        const [next] = value;
        onCommitRef.current(next);
        const committedSeek = usePlayer.getState().seekTime;
        clearCommitTimer();
        setPendingCommit({ value: next, seekTime: committedSeek });
        commitTimerRef.current = setTimeout(() => {
            commitTimerRef.current = null;
            setPendingCommit(null);
        }, COMMIT_HOLD_MS);
    }, [clearCommitTimer]);

    // 提交期间若外部触发了新的 seek（如切句、点侧边字幕），立即让位给最新播放进度
    const isHoldingCommit = pendingCommit !== null && pendingCommit.seekTime === seekTime;
    const displayValue = dragValue ?? (isHoldingCommit ? pendingCommit.value : playTime);

    return {
        displayValue,
        sliderProps: {
            onPointerDown,
            onPointerUp,
            onPointerCancel,
            onLostPointerCapture,
            onKeyDown: preventSliderArrowKeys,
            onValueChange,
            onValueCommit,
        },
    };
}
