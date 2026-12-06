import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Virtuoso } from 'react-virtuoso';
import { shallow } from 'zustand/shallow';
import { twJoin } from 'tailwind-merge';
import { useTranslation as useI18nTranslation } from 'react-i18next';
import SideSentence from '../SideSentence';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayerUi } from '@/fronted/features/player/playerUiStore';
import { isSidebarHiddenByEnglish } from '@/fronted/features/player/components/sidePanelVisibility';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import useLayout from '@/fronted/hooks/useLayout';
import { cn } from '@/fronted/lib/utils';
import useSubtitleScroll, { useSubtitleScrollState } from '@/fronted/features/player/hooks/useSubtitleScroll';
import { useSideTranslationHold } from '@/fronted/features/player/hooks/useSideTranslationHold';
import { captureBefore } from '@/fronted/features/player/hooks/sidebarAnchorProbe';
import {
    PLAYER_SIDEBAR_SCROLLER_TESTID,
    recordScrollRequest,
} from '@/fronted/features/player/dev/scrollWriteLog';
import useBoundary from '@/fronted/features/player/hooks/useBoundary';
import type { Sentence } from '@/common/types/SentenceC';

const VirtuosoHeader = () => <div className={cn('h-0.5')} />;
const VirtuosoFooter = () => <div className="h-52" />;
const VIRTUOSO_COMPONENTS = {
    Header: VirtuosoHeader,
    Footer: VirtuosoFooter,
};

/** 生成稳定的 Virtuoso 行键，避免增量追加/头插时复用错位节点。 */
const computeVirtuosoItemKey = (_index: number, item: Sentence) => `${item.fileHash}-${item.index}`;

export default function Subtitle() {
    const showSideBar = useLayout((state) => state.showSideBar);
    const showEn = usePlayerUi((state) => state.showEn);
    const syncSide = usePlayerUi((state) => state.syncSide);
    const showSideTranslation = usePlayerUi((state) => state.showSideTranslation);
    const changeShowSideTranslation = usePlayerUi((state) => state.changeShowSideTranslation);
    const { t } = useI18nTranslation('player');
    // 「随英文字幕隐藏」把侧栏收起时，卡片文案是 opacity-0，chip 是这块空白唯一的解释
    const sidebarHiddenByEnglish = isSidebarHiddenByEnglish(syncSide, showEn);
    const { currentSentence, subtitle, singleRepeat, hoverRepeat, sentenceLoop, loopPassThrough, virtualGroup } = usePlayerState((s) => ({
        currentSentence: s.currentSentence,
        subtitle: s.sentences,
        singleRepeat: s.singleRepeat,
        hoverRepeat: s.hoverRepeat,
        sentenceLoop: s.sentenceLoop,
        loopPassThrough: s.loopPassThrough,
        virtualGroup: s.virtualGroup,
    }), shallow);
    const { setBoundaryRef } = useBoundary();

    const scrollerRef = useRef<HTMLElement | Window | null>(null);
    /** 卸载当前滚动容器上用户输入监听的函数；容器（重）挂载时先卸载旧监听 */
    const detachUserInputRef = useRef<(() => void) | null>(null);

    const {
        scrollState,
        onScrolling,
        updateCurrentRef,
        setVirtuoso,
        updateVisibleRange,
        delaySetNormal,
        syncIntoView,
    } = useSubtitleScrollState((s) => ({
        scrollState: s.scrollState,
        onScrolling: s.onScrolling,
        updateCurrentRef: s.updateCurrentRef,
        setVirtuoso: s.setVirtuoso,
        updateVisibleRange: s.updateVisibleRange,
        delaySetNormal: s.delaySetNormal,
        syncIntoView: s.syncIntoView,
    }), shallow);

    const subtitleSessionKey = subtitle.length > 0 ? subtitle[0].fileHash : null;
    const currentSentenceKey = currentSentence
        ? `${currentSentence.fileHash}:${currentSentence.index}`
        : null;
    const pendingPrependRef = useRef<{ sessionKey: string; newAnchorPos: number; offset: number } | null>(null);

    // 仅在切换字幕会话/清空列表时重置去重记忆：同会话增量合并不清空 lastSyncIndex。
    useEffect(() => {
        useSubtitleScroll.getState().resetSyncDedupe();
    }, [subtitleSessionKey]);

    // 仅在当前句身份或字幕会话变化时执行切句跟随；同会话增量头插引起的下标顺移不触发切句滚动。
    useEffect(() => {
        const { currentSentence: latestCurrent, sentences: latestSentences } = usePlayer.getState();
        if (!latestCurrent || latestSentences.length === 0) {
            return;
        }
        const pos = latestSentences.findIndex(
            (item) => item.index === latestCurrent.index && item.fileHash === latestCurrent.fileHash
        );
        if (pos < 0) {
            return;
        }
        syncIntoView(pos);
    }, [currentSentenceKey, subtitleSessionKey, syncIntoView]);

    // 同步订阅 store 变化（早于 React 重渲染）：同会话增量合并前采样可视区首行锚点并平移滚动记忆。
    useEffect(() => {
        return usePlayer.subscribe((state, prevState) => {
            if (
                state.sentences === prevState.sentences
                || prevState.sentences.length === 0
                || state.sentences.length <= prevState.sentences.length
                || prevState.sentences[0].fileHash !== state.sentences[0].fileHash
            ) {
                return;
            }

            const sessionKey = state.sentences[0].fileHash;
            let hasAnchorPrepend = false;
            const scroller = scrollerRef.current;
            if (scroller instanceof HTMLElement) {
                const before = captureBefore(scroller);
                if (before) {
                    const oldAnchorPos = prevState.sentences.findIndex((item) => item.index === before.anchor.index);
                    const newAnchorPos = state.sentences.findIndex((item) => item.index === before.anchor.index);
                    if (oldAnchorPos >= 0 && newAnchorPos > oldAnchorPos) {
                        const paddingTop = parseFloat(window.getComputedStyle(scroller).paddingTop) || 0;
                        pendingPrependRef.current = {
                            sessionKey,
                            newAnchorPos,
                            offset: -(before.anchor.top - paddingTop),
                        };
                        hasAnchorPrepend = true;
                    }
                }
            }

            let shift: { from: number; to: number } | undefined;
            if (
                prevState.currentSentence
                && state.currentSentence
                && prevState.currentSentence.fileHash === state.currentSentence.fileHash
                && prevState.currentSentence.index === state.currentSentence.index
            ) {
                const targetIndex = state.currentSentence.index;
                const oldCurPos = prevState.sentences.findIndex((item) => item.index === targetIndex);
                const newCurPos = state.sentences.findIndex((item) => item.index === targetIndex);
                if (oldCurPos >= 0 && newCurPos >= 0 && newCurPos !== oldCurPos) {
                    shift = { from: oldCurPos, to: newCurPos };
                }
            }

            if (hasAnchorPrepend || shift) {
                useSubtitleScroll.getState().beginPrependCompensation(shift);
            }
        });
    }, []);

    // 在 Virtuoso 完成新列表挂载后、浏览器绘制前将原锚点行立即钉回原可视位置。
    useLayoutEffect(() => {
        const pending = pendingPrependRef.current;
        pendingPrependRef.current = null;
        if (!pending || pending.sessionKey !== subtitleSessionKey || pending.newAnchorPos >= subtitle.length) {
            return;
        }
        const virtuoso = useSubtitleScroll.getState().internal.virtuoso;
        if (!virtuoso) {
            return;
        }
        useSubtitleScroll.getState().refreshPrependGuard();
        recordScrollRequest('subtitle-scroll:prepend-hold');
        virtuoso.scrollToIndex({
            index: pending.newAnchorPos,
            align: 'start',
            offset: pending.offset,
            behavior: 'auto',
        });
    }, [subtitle, subtitleSessionKey]);

    // 「侧栏译文」切换后保持阅读位置：行高变化会让整个列表位移，这里把用户正在读的那一行钉回原处。
    // 具体策略（等布局稳定 → 逐轮逼近 → 收敛/放弃）在 useSideTranslationHold 里，
    // 不要在组件里另行写 scrollTop，否则又会和 Virtuoso 的分批重测抢位置。
    const getScroller = useCallback(() => {
        const scroller = scrollerRef.current;
        return scroller instanceof HTMLElement ? scroller : null;
    }, []);
    useSideTranslationHold(getScroller);

    useEffect(() => {
        return () => {
            detachUserInputRef.current?.();
            detachUserInputRef.current = null;
        };
    }, []);
    const dragStateRef = useRef<{
        active: boolean;
        startListPosition: number | null;
        lastListPosition: number | null;
        sentence: Sentence | null;
    }>({
        active: false,
        startListPosition: null,
        lastListPosition: null,
        sentence: null,
    });

    const selectionRangeRef = useRef<{ startPos: number; endPos: number } | null>(null);

    const virtualGroupMeta = useMemo(() => {
        if (!virtualGroup.active || virtualGroup.sentences.length < 2) {
            return {
                hasGroup: false,
                keyGroupSet: new Set<string>(),
                firstKey: null as string | null,
                lastKey: null as string | null,
            };
        }

        const keyGroupSet = new Set(virtualGroup.sentences.map((s) => `${s.fileHash}-${s.index}`));
        const first = virtualGroup.sentences[0];
        const last = virtualGroup.sentences[virtualGroup.sentences.length - 1];
        return {
            hasGroup: true,
            keyGroupSet,
            firstKey: first ? `${first.fileHash}-${first.index}` : null,
            lastKey: last ? `${last.fileHash}-${last.index}` : null,
        };
    }, [virtualGroup]);

    const applySelectionRange = useCallback((startPos: number, endPos: number) => {
        const normalizedStart = Math.min(startPos, endPos);
        const normalizedEnd = Math.max(startPos, endPos);

        if (selectionRangeRef.current &&
            selectionRangeRef.current.startPos === normalizedStart &&
            selectionRangeRef.current.endPos === normalizedEnd) {
            return;
        }

        if (normalizedEnd !== normalizedStart) {
            selectionRangeRef.current = { startPos: normalizedStart, endPos: normalizedEnd };
            const latestSubtitle = usePlayer.getState().sentences;
            const selectedSentences = latestSubtitle.slice(normalizedStart, normalizedEnd + 1);
            playerActions.setVirtualGroupBySentences(selectedSentences);
        } else {
            selectionRangeRef.current = null;
            playerActions.clearVirtualGroup();
        }
    }, []);

    const finalizeSelection = useCallback(() => {
        const state = dragStateRef.current;
        if (!state.active) {
            return;
        }

        state.active = false;
        const { startListPosition, lastListPosition, sentence } = state;

        if (
            startListPosition !== null &&
            lastListPosition !== null &&
            Math.abs(lastListPosition - startListPosition) >= 1
        ) {
            applySelectionRange(startListPosition, lastListPosition);
        } else if (sentence) {
            playerActions.clearVirtualGroup();
            playerActions.gotoSentence(sentence);
            if (scrollState === 'USER_BROWSING') {
                delaySetNormal();
            }
        }

        selectionRangeRef.current = null;
        dragStateRef.current = {
            active: false,
            startListPosition: null,
            lastListPosition: null,
            sentence: null,
        };
    }, [applySelectionRange, delaySetNormal, scrollState]);

    useEffect(() => {
        window.addEventListener('mouseup', finalizeSelection);
        return () => {
            window.removeEventListener('mouseup', finalizeSelection);
        };
    }, [finalizeSelection]);

    const handleMouseDown = useCallback((sentence: Sentence, listPosition: number) => (event: React.MouseEvent) => {
        event.preventDefault();
        dragStateRef.current = {
            active: true,
            startListPosition: listPosition,
            lastListPosition: listPosition,
            sentence,
        };
        selectionRangeRef.current = null;
    }, []);

    const handleMouseEnter = useCallback((_sentence: Sentence, listPosition: number) => () => {
        const state = dragStateRef.current;
        if (!state.active || state.startListPosition === null) {
            return;
        }

        state.lastListPosition = listPosition;
        applySelectionRange(state.startListPosition, listPosition);
    }, [applySelectionRange]);

    const handleMouseUp = useCallback(() => {
        finalizeSelection();
    }, [finalizeSelection]);

    /**
     * Virtuoso 滚动容器（重）挂载时挂载/卸载用户输入监听。
     * 滚轮、滚动条拖拽、翻页键发生在自动滚动（AUTO_SCROLLING）期间时立即中断跟读，
     * 避免平滑动画与用户输入争夺滚动位置；其他状态下 onUserInterrupt 自身为空操作。
     */
    const handleScrollerRef = useCallback((ref: unknown) => {
        detachUserInputRef.current?.();
        detachUserInputRef.current = null;
        const scroller = ref as HTMLElement | null;
        scrollerRef.current = scroller;
        if (!scroller) {
            return;
        }
        // 稳定标识：滚动容器是自动化用例进入滚动世界的唯一入口
        scroller.setAttribute('data-testid', PLAYER_SIDEBAR_SCROLLER_TESTID);
        const interruptAutoScroll = () => {
            useSubtitleScroll.getState().onUserInterrupt();
        };
        const handlePointerDown = (e: PointerEvent) => {
            // 事件 target 为滚动容器本身说明按下的是滚动条区域，而非字幕行
            if (e.target === scroller) {
                interruptAutoScroll();
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                interruptAutoScroll();
            }
        };
        scroller.addEventListener('wheel', interruptAutoScroll, { passive: true });
        scroller.addEventListener('pointerdown', handlePointerDown);
        scroller.addEventListener('keydown', handleKeyDown);
        detachUserInputRef.current = () => {
            scroller.removeEventListener('wheel', interruptAutoScroll);
            scroller.removeEventListener('pointerdown', handlePointerDown);
            scroller.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    const handleRangeChanged = useCallback(({ startIndex, endIndex }: { startIndex: number; endIndex: number }) => {
        updateVisibleRange([startIndex, endIndex]);
    }, [updateVisibleRange]);

    const renderItem = useCallback((listPosition: number, item: Sentence) => {
        const isCurrent = !!currentSentence && item.index === currentSentence.index && item.fileHash === currentSentence.fileHash;
        const itemKey = `${item.fileHash}-${item.index}`;
        const isSelected =
            virtualGroupMeta.hasGroup &&
            virtualGroupMeta.keyGroupSet.has(itemKey);
        const isGroupStart = isSelected && itemKey === virtualGroupMeta.firstKey;
        const isGroupEnd = isSelected && itemKey === virtualGroupMeta.lastKey;
        return (
            // 拖拽选区容器：鼠标按下/进入/抬起用于区间选择，不承担点击交互；
            // 由外层 py-[3px] 统一提供 3px+3px=6px 句间距（与原 my-1.5 折叠后间距一致），避免 margin 折叠导致连接桥错位
            // eslint-disable-next-line jsx-a11y/no-static-element-interactions
            <div
                className="py-[3px]"
                onMouseDown={handleMouseDown(item, listPosition)}
                onMouseEnter={handleMouseEnter(item, listPosition)}
                onMouseUp={handleMouseUp}
                data-testid="sentence-card"
                data-index={item.index}
                data-current={isCurrent ? 'true' : 'false'}
            >
                <SideSentence
                    sentence={item}
                    onClick={() => {
                        // handled via drag finalize logic
                    }}
                    isCurrent={isCurrent}
                    isRepeat={singleRepeat || hoverRepeat || sentenceLoop !== null}
                    isPassThrough={loopPassThrough}
                    selectionState={
                        isSelected
                            ? {
                                isMember: true,
                                isGroupStart,
                                isGroupEnd,
                            }
                            : undefined
                    }
                    ref={(ref) => {
                        if (isCurrent) {
                            updateCurrentRef(ref, listPosition);
                        }
                    }}
                />
            </div>
        );
    }, [
        currentSentence,
        handleMouseDown,
        handleMouseEnter,
        handleMouseUp,
        singleRepeat,
        hoverRepeat,
        sentenceLoop,
        loopPassThrough,
        updateCurrentRef,
        virtualGroupMeta,
    ]);

    const render = () => {
        return (
            <div className="w-full h-full relative" ref={setBoundaryRef}>
                <Virtuoso
                    onScroll={onScrolling}
                    scrollerRef={handleScrollerRef}
                    increaseViewportBy={200}
                    minOverscanItemCount={{ top: 3, bottom: 6 }}
                    defaultItemHeight={55}
                    ref={setVirtuoso}
                    className={twJoin(
                        'h-full w-full overflow-y-auto text-stone-600 dark:text-neutral-200 py-2',
                        'scrollbar-thin scrollbar-thumb-rounded-full',
                        'scrollbar-thumb-stone-300/60 dark:scrollbar-thumb-neutral-700/60 hover:scrollbar-thumb-stone-400 dark:hover:scrollbar-thumb-neutral-500',
                        showSideBar && 'scrollbar-none'
                    )}
                    data={subtitle}
                    computeItemKey={computeVirtuosoItemKey}
                    rangeChanged={handleRangeChanged}
                    itemContent={renderItem}
                    components={VIRTUOSO_COMPONENTS}
                />

                {/* 侧栏译文被关掉后就地提示并给回开按钮。
                    放在 Virtuoso 之外（absolute，不设 Header/Footer）：既不占列表行高，
                    也不会随句子卡片一起淡出——侧栏被收起时它必须还在，否则用户看不出发生了什么。 */}
                {!showSideTranslation && (
                    <div className="absolute right-2 top-2 z-10 pointer-events-none">
                        <button
                            type="button"
                            onClick={() => changeShowSideTranslation()}
                            title={sidebarHiddenByEnglish ? t('controlBox.sidebarHiddenNow') : undefined}
                            className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-muted/80 px-2 py-0.5 text-[10px] leading-tight text-muted-foreground backdrop-blur transition-colors hover:text-foreground"
                        >
                            <span>{t('controlBox.sideTranslationHiddenChip')}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium">{t('controlBox.sideTranslationShowAction')}</span>
                        </button>
                    </div>
                )}
            </div>
        );
    };

    return render();
}
