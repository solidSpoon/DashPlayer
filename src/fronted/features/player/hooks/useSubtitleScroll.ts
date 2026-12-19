/**
 * 管理字幕自动滚动状态、可视边界和当前高亮项的滚动同步。
 *
 * 第一性原理：用平滑动画把当前句展示在可视窗口内。
 * 所有瞬移（behavior: 'auto'）都是特例——连按切句时动画跟不上节奏，
 * 需要即刻把当前行钉在边界上，等切句停歇后再平滑归位到顶部。
 */
import type { VirtuosoHandle } from 'react-virtuoso';
import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import type { Ele } from './useBoundary';
import useLayout from '@/fronted/hooks/useLayout';
import { recordScrollRequest } from '@/fronted/features/player/dev/scrollWriteLog';

export type ScrollState =
    /** 用户正在浏览，自动滚动完全让位 */
    | 'USER_BROWSING'
    /** 自动滚动执行中（瞬跳或平滑） */
    | 'AUTO_SCROLLING'
    /** 跟读待命，当前句变化时执行滚动编排 */
    | 'NORMAL'
    /** 卡片/全屏模式切换期间界面跳变，冻结一切判定 */
    | 'PAUSE_MEASUREMENT';

/** 滚动状态机的定时常量（毫秒） */
const TIMING = {
    /** 用户浏览态下，当前句回到边界内后恢复跟读的延时 */
    RESUME_NORMAL: 150,
    /** 自动滚动结束后回归 NORMAL 的沉降延时 */
    AUTO_SETTLE: 300,
    /** 底部两阶段编排：等待切句停歇的防抖时长 */
    PIN_DEBOUNCE: 250,
    /** 第二阶段平滑归顶后的沉降延时 */
    TOP_SETTLE: 500,
    /** 模式切换期间冻结测量的时长 */
    PAUSE_MEASUREMENT: 500,
    /** 头插锚点补偿写入后忽略瞬态 scroll 事件的沉降时长（覆盖 Virtuoso 内部 150ms 重试窗口） */
    PREPEND_SETTLE: 200,
};

/** 字幕跟随状态，包含当前行、滚动进度和可视区域的测量入口。 */
export type SubtitleScrollState = {
    internal: {
        virtuoso: VirtuosoHandle | null;
        /** 当前句在 Virtuoso 列表中的数组下标（0 ~ sentences.length - 1），与 DOM 无关 */
        currentListPosition: number;
        /** currentRef 指向的行的列表下标；与 currentListPosition 不一致说明目标行尚未渲染 */
        currentRefPosition: number;
        currentRef: HTMLDivElement | null;
        scrollStatusTimer: number | undefined | NodeJS.Timeout;
        scrollTopTimer: number | undefined | NodeJS.Timeout;
        /** Virtuoso 当前渲染的列表范围 [start, end]（含视口外 overscan 缓冲） */
        visibleRange: [number, number];
        /**
         * 上一次因 ref 未刷新而延迟同步的位置。
         * 同一位置只延迟一拍：延迟后 ref 仍未就绪说明目标行真未渲染，按远距离跳转处理。
         */
        deferredPosition: number;
        /** 上一次完成同步时的列表位置；用于判断本次切句方向（向上/向下） */
        lastSyncedPosition: number;
        /** 已有待执行的同步调度标记，防止重复堆叠 */
        syncPending: boolean;
        /** 用户通过输入中断了自动滚动，下一次 onScroll 应跳过状态判断 */
        interrupted: boolean;
        /**
         * 上次已排队同步的目标行下标。
         * 列表只会因为行高变化重排时，Virtuoso 会重新挂当前行的 ref（并发出 scroll/range 事件），
         * 这些回调的目标下标与上次相同；把「同一下标」当成重复请求丢掉，
         * 否则重排会被误认为切句，把用户已经滚开的位置又拉回当前句。
         */
        lastSyncIndex: number;
        /**
         * 「保持阅读位置」意图执行中。
         * hold 期间把自动跟随整体挂起：两者都想决定滚动位置，同时跑只会互相拉扯，
         * hold 结束后也不补算——用户主动切换布局时，位置以 hold 的结果为准。
         */
        holdActive: boolean;
        /** 头插锚点补偿保护期标记：为 true 时忽略瞬态滚动事件，防止误切换为浏览态。 */
        compensatingPrepend: boolean;
        /** 自动结束头插补偿保护期的定时器。 */
        compensateTimer: number | undefined | NodeJS.Timeout;
    };
    scrollState: ScrollState;
    /** 实时读取字幕安全边界，容器隐藏时没有可用坐标。 */
    readBoundary: (() => Ele | null) | null;
};

/** 字幕跟随、手动浏览和布局变化的操作入口。 */
export type SubtitleScrollActions = {
    onScrolling: () => void;
    updateCurrentRef: (ref: HTMLDivElement | null, listPosition: number) => void;
    /** 统一的同步入口：确保当前句位于可视边界内（第一性原理的实现） */
    syncIntoView: (listPosition: number) => void;
    onUserFinishScrolling: () => void;
    setVirtuoso: (virtuoso: VirtuosoHandle) => void;
    setBoundaryReader: (reader: SubtitleScrollState['readBoundary']) => void;
    updateVisibleRange: (range: [number, number]) => void;
    pauseMeasurement: () => void;
    delaySetNormal: () => void;
    /** 用户输入（滚轮/滚动条/翻页键）中断自动滚动时调用，立即切换到浏览模式 */
    onUserInterrupt: () => void;
    /**
     * 清掉「上次同步下标」的去重记忆。
     * 字幕列表整体换掉（换视频/重新加载）后，同一下标代表的是另一句，必须允许重新同步一次。
     */
    resetSyncDedupe: () => void;
    /** 挂起/恢复自动跟随；由「侧栏译文」hold 意图在自身生命周期内调用。 */
    setHoldActive: (active: boolean) => void;
    /**
     * 开启头插锚点补偿保护窗口，并在同会话头插导致当前句数组下标顺移时同步平移内部下标记忆。
     *
     * @param shift 可选的下标平移映射（仅当 `from !== to` 时平移内部记忆，不改变滚动状态）。
     */
    beginPrependCompensation: (shift?: { from: number; to: number }) => void;
    /**
     * 刷新头插补偿保护期定时器（即将执行补偿滚动前调用，从此刻起延后沉降结束时间）。
     */
    refreshPrependGuard: () => void;
};

const getEle = (ele: HTMLDivElement): Ele => {
    const rect = ele.getBoundingClientRect();
    return {
        yt: rect.top,
        yb: rect.bottom,
    };
};

const useSubtitleScroll = create(
    subscribeWithSelector<SubtitleScrollState & SubtitleScrollActions>(
        (set, get) => {
            /** 取消所有挂起的状态/滚动定时器 */
            const cancelPendingTimers = () => {
                const internal = get().internal;
                if (internal.scrollStatusTimer) {
                    clearTimeout(internal.scrollStatusTimer);
                    internal.scrollStatusTimer = undefined;
                }
                if (internal.scrollTopTimer) {
                    clearTimeout(internal.scrollTopTimer);
                    internal.scrollTopTimer = undefined;
                }
            };

            /** 延迟回归 NORMAL；自动滚动期间的每次 scroll 事件都会重置该计时 */
            const delaySetNormal = (delay = TIMING.AUTO_SETTLE) => {
                const internal = get().internal;
                if (internal.scrollStatusTimer) {
                    clearTimeout(internal.scrollStatusTimer);
                }
                internal.scrollStatusTimer = setTimeout(() => {
                    set({ scrollState: 'NORMAL' });
                }, delay);
            };

            /**
             * 执行一次自动滚动并进入 AUTO_SCROLLING。
             * 瞬移（smooth: false）仅用于连按切句时把当前行钉在边界，其余场景应传 smooth。
             */
            const executeScroll = (
                virtuoso: VirtuosoHandle,
                listPosition: number,
                options?: { align?: 'start' | 'center' | 'end'; smooth?: boolean }
            ) => {
                cancelPendingTimers();
                set({ scrollState: 'AUTO_SCROLLING' });
                // 应用发起、库内部写 scrollTop：不记一笔的话，埋点里就看不到这次写入
                recordScrollRequest('subtitle-scroll:scroll-to-index');
                virtuoso.scrollToIndex({
                    index: listPosition,
                    align: options?.align,
                    behavior: options?.smooth ? 'smooth' : 'auto',
                });
                delaySetNormal();
            };

            /**
             * 用同一时刻的视口坐标判断当前行是否完整可见。
             * 行不在渲染范围（含游离的旧 DOM 节点）或边界未就绪时一律视为不可见。
             */
            const inBoundary = (boundary = get().readBoundary?.()) => {
                const { internal } = get();
                if (!boundary || !internal.currentRef) {
                    return false;
                }
                const pos = internal.currentRefPosition;
                if (pos < internal.visibleRange[0] || pos > internal.visibleRange[1]) {
                    return false;
                }
                const ele = getEle(internal.currentRef);
                return ele.yt >= boundary.yt && ele.yb <= boundary.yb;
            };

            /**
             * 调度一次异步同步；syncPending 防止重复堆叠。
             * 回调始终同步到最新的目标位置，切句连发时过期目标自然被新目标覆盖。
             */
            const scheduleSync = () => {
                const internal = get().internal;
                // hold 意图执行期间不排队任何自动跟随，避免两个写入方抢同一个 scrollTop
                if (internal.holdActive) {
                    return;
                }
                // 记下本次要追的目标下标（推后执行期间目标可能又变，以最新的为准）
                internal.lastSyncIndex = internal.currentListPosition;
                if (internal.syncPending) {
                    return;
                }
                internal.syncPending = true;
                setTimeout(() => {
                    get().syncIntoView(get().internal.currentListPosition);
                }, 0);
            };

            /** 取消头插补偿保护期定时器并关闭保护标记。 */
            const clearPrependGuard = () => {
                const internal = get().internal;
                if (internal.compensateTimer) {
                    clearTimeout(internal.compensateTimer);
                    internal.compensateTimer = undefined;
                }
                internal.compensatingPrepend = false;
            };

            /** 开启或延续头插补偿保护期，超时后自动结束。 */
            const armPrependGuard = () => {
                const internal = get().internal;
                if (internal.compensateTimer) {
                    clearTimeout(internal.compensateTimer);
                }
                internal.compensatingPrepend = true;
                internal.compensateTimer = setTimeout(() => {
                    const currentInternal = get().internal;
                    currentInternal.compensateTimer = undefined;
                    currentInternal.compensatingPrepend = false;
                }, TIMING.PREPEND_SETTLE);
            };

            return {
                internal: {
                    virtuoso: null,
                    currentListPosition: -1,
                    currentRefPosition: -1,
                    scrollStatusTimer: undefined,
                    scrollTopTimer: undefined,
                    currentRef: null,
                    visibleRange: [0, 0],
                    deferredPosition: -1,
                    lastSyncedPosition: -1,
                    lastSyncIndex: -1,
                    syncPending: false,
                    interrupted: false,
                    holdActive: false,
                    compensatingPrepend: false,
                    compensateTimer: undefined,
                },
                scrollState: 'NORMAL',
                readBoundary: null,
                onScrolling: () => {
                    const cs = get().scrollState;
                    if (cs === 'PAUSE_MEASUREMENT') {
                        return;
                    }
                    if (get().internal.compensatingPrepend) {
                        return;
                    }
                    // 用户输入中断后，跳过一拍 scroll 事件，防止自动滚动动画残余触发误切换
                    if (get().internal.interrupted) {
                        get().internal.interrupted = false;
                        return;
                    }
                    if (cs === 'USER_BROWSING') {
                        // 只有当前句重新回到安全边界内时，才恢复 NORMAL 状态
                        if (inBoundary()) {
                            delaySetNormal(TIMING.RESUME_NORMAL);
                        }
                        return;
                    }
                    if (cs === 'NORMAL') {
                        // 边界未就绪时不做越界判定，避免启动期误判为浏览态
                        const boundary = get().readBoundary?.();
                        if (!boundary) {
                            return;
                        }
                        if (get().internal.currentRef && !inBoundary(boundary)) {
                            cancelPendingTimers();
                            set({ scrollState: 'USER_BROWSING' });
                        }
                        return;
                    }
                    delaySetNormal();
                },
                updateCurrentRef: (ref: HTMLDivElement | null, listPosition: number) => {
                    const internal = get().internal;
                    if (internal.currentRefPosition === listPosition && internal.currentRef === ref) {
                        return;
                    }
                    internal.currentRef = ref;
                    internal.currentRefPosition = listPosition;
                    internal.currentListPosition = listPosition;

                    // hold 意图执行期间不跟进：此时重挂 ref 是行高变化引起的重排，不是切句
                    if (internal.holdActive) {
                        return;
                    }

                    const currentScrollState = get().scrollState;

                    // 浏览态下若播放自然推进使新的当前句进入边界，自动恢复跟读
                    if (currentScrollState === 'USER_BROWSING') {
                        // 记下这个下标：浏览态期间我们已经知道它且决定不同步，
                        // 否则重排后状态回落 NORMAL、Virtuoso 重挂 ref 时，
                        // 同一下标会被当成「新目标」而把用户滚到的位置拉回当前句
                        internal.lastSyncIndex = listPosition;
                        if (ref && inBoundary()) {
                            delaySetNormal(TIMING.RESUME_NORMAL);
                        }
                        return;
                    }

                    if (!ref || currentScrollState === 'PAUSE_MEASUREMENT') {
                        return;
                    }
                    // 目标行没变：这是列表重排（行高变化后 Virtuoso 重挂 ref）引起的回调，不是切句。
                    // 此时不该再同步一次，否则会把用户已经滚开的位置拉回当前句。
                    if (listPosition === internal.lastSyncIndex) {
                        return;
                    }
                    scheduleSync();
                },
                /**
                 * 统一同步入口：把当前句送回可视边界内。
                 * - 目标行 ref 未刷新但仍在渲染范围内：等一拍（Virtuoso 行重渲染滞后于
                 *   effect 执行），ref 刷新后再实测判定，避免把正常切句误判为远跳
                 * - 目标行未渲染（远距离跳转）：按方向直接 scrollToIndex 对齐
                 * - 目标行已渲染且在边界内：不动
                 * - 向上切句或越出上边界：瞬跳对齐顶部
                 * - 越出下边界：两阶段——先瞬移钉在下边界，停歇后平滑归顶
                 */
                syncIntoView: (listPosition: number) => {
                    const { scrollState, readBoundary, internal } = get();
                    internal.syncPending = false;
                    if (internal.holdActive) {
                        return;
                    }
                    if (scrollState === 'USER_BROWSING' || scrollState === 'PAUSE_MEASUREMENT') {
                        return;
                    }
                    // 记下这次处理过的目标：随后因为重排而重挂 ref 的回调目标与它相同，应当被去重拦下
                    internal.lastSyncIndex = listPosition;
                    const { virtuoso } = internal;
                    const boundary = readBoundary?.();
                    if (!virtuoso || !boundary || listPosition < 0) {
                        return;
                    }

                    const ref = internal.currentRef;
                    if (!ref || internal.currentRefPosition !== listPosition) {
                        // 目标行仍在渲染范围内：ref 回调只是晚于 effect 一拍，此时远跳会
                        // 把行瞬移到底部再触发两阶段归顶（实测坐标必越界），必须等 ref
                        // 刷新后实测再判定；同一位置只等一拍，防止死循环
                        const inRange =
                            listPosition >= internal.visibleRange[0] &&
                            listPosition <= internal.visibleRange[1];
                        if (inRange && internal.deferredPosition !== listPosition) {
                            internal.currentListPosition = listPosition;
                            internal.deferredPosition = listPosition;
                            scheduleSync();
                            return;
                        }
                        // 切句方向基于"上一次完成同步的位置"判断
                        const movingUp =
                            internal.lastSyncedPosition >= 0 &&
                            listPosition < internal.lastSyncedPosition;
                        internal.lastSyncedPosition = listPosition;
                        internal.currentListPosition = listPosition;
                        internal.deferredPosition = -1;
                        executeScroll(virtuoso, listPosition, { align: movingUp ? 'start' : 'end' });
                        return;
                    }

                    // 切句方向基于"上一次完成同步的位置"判断：currentListPosition 在
                    // updateCurrentRef 调度前就已被写为目标值，不能用它判向
                    const movingUp =
                        internal.lastSyncedPosition >= 0 &&
                        listPosition < internal.lastSyncedPosition;
                    internal.lastSyncedPosition = listPosition;
                    internal.currentListPosition = listPosition;
                    internal.deferredPosition = -1;

                    const ele = getEle(ref);
                    if (ele.yt >= boundary.yt && ele.yb <= boundary.yb) {
                        return;
                    }

                    // 向上切句或越出上边界：瞬跳严格对齐顶部，绝不贴底
                    if (movingUp || ele.yt < boundary.yt) {
                        executeScroll(virtuoso, listPosition, { align: 'start' });
                        return;
                    }

                    // 越出下边界，两阶段编排：
                    // 第一阶段：立即以最小距离瞬移，把当前行钉在下边界（连按切句不跳变）
                    cancelPendingTimers();
                    set({ scrollState: 'AUTO_SCROLLING' });
                    const { showSideBar } = useLayout.getState();
                    if (showSideBar) {
                        // 小窗容器被 CSS transform 缩放，scrollBy 的布局像素与视觉坐标不一致，
                        // 改用 Virtuoso 原生对齐规避缩放换算
                        recordScrollRequest('subtitle-scroll:pin-end');
                        virtuoso.scrollToIndex({ index: listPosition, align: 'end', behavior: 'auto' });
                    } else {
                        recordScrollRequest('subtitle-scroll:scroll-by');
                        virtuoso.scrollBy({ top: ele.yb - boundary.yb });
                    }

                    // 第二阶段：切句停歇后，平滑把当前行滚动到顶部
                    internal.scrollTopTimer = setTimeout(() => {
                        const cs = get().scrollState;
                        if (cs === 'USER_BROWSING' || cs === 'PAUSE_MEASUREMENT') {
                            return;
                        }
                        const targetPosition = get().internal.currentListPosition;
                        if (targetPosition < 0) {
                            return;
                        }
                        set({ scrollState: 'AUTO_SCROLLING' });
                        recordScrollRequest('subtitle-scroll:settle-to-start');
                        virtuoso.scrollToIndex({
                            index: targetPosition,
                            align: 'start',
                            behavior: 'smooth',
                        });
                        delaySetNormal(TIMING.TOP_SETTLE);
                    }, TIMING.PIN_DEBOUNCE);
                },
                onUserFinishScrolling: () => {
                    const { virtuoso, currentListPosition } = get().internal;
                    if (virtuoso && currentListPosition >= 0) {
                        // 悬浮按钮/快捷键返回当前播放位置：平滑回到当前句
                        executeScroll(virtuoso, currentListPosition, { smooth: true });
                    }
                },
                /**
                 * 注册实时测量函数，卸载时清除对容器的引用。
                 * 边界变化（分栏拖动、窗口缩放、全屏切换）可能把当前行挤出屏幕，
                 * NORMAL 态下重新调度一次同步，把当前行拉回边界内。
                 */
                setBoundaryReader: (readBoundary) => {
                    set({ readBoundary });
                    const { scrollState } = get();
                    if (!readBoundary || scrollState !== 'NORMAL') {
                        return;
                    }
                    scheduleSync();
                },
                setVirtuoso: (virtuoso: VirtuosoHandle) => {
                    const internal = get().internal;
                    internal.virtuoso = virtuoso;
                    // 列表实例是新挂的：去重记忆作废，否则新列表同一下标的首次同步会被误判成重复请求
                    internal.lastSyncIndex = -1;
                },
                updateVisibleRange: (range: [number, number]) => {
                    const current = get().internal.visibleRange;
                    if (current[0] === range[0] && current[1] === range[1]) {
                        return;
                    }
                    get().internal.visibleRange = range;

                    if (get().scrollState === 'USER_BROWSING' && inBoundary()) {
                        delaySetNormal(TIMING.RESUME_NORMAL);
                    }
                },
                /**
                 * 卡片/全屏模式切换期间暂停滚动测量，避免界面跳变过程中的边界抖动误触发状态切换。
                 * 恢复前校验状态仍为 PAUSE_MEASUREMENT：暂停期间用户若主动滚动进入浏览态，
                 * 则放弃恢复快照，避免覆盖用户意图导致自动滚动复活。
                 */
                pauseMeasurement: () => {
                    const { scrollState } = get();
                    if (scrollState === 'PAUSE_MEASUREMENT') {
                        return;
                    }
                    set({ scrollState: 'PAUSE_MEASUREMENT' });
                    setTimeout(() => {
                        if (get().scrollState !== 'PAUSE_MEASUREMENT') {
                            return;
                        }
                        set({ scrollState });
                        get().onScrolling();
                    }, TIMING.PAUSE_MEASUREMENT);
                },
                delaySetNormal,
                onUserInterrupt: () => {
                    const { scrollState, internal } = get();
                    if (internal.compensatingPrepend) {
                        clearPrependGuard();
                    }
                    if (scrollState !== 'AUTO_SCROLLING') {
                        return;
                    }
                    internal.interrupted = true;
                    cancelPendingTimers();
                    set({ scrollState: 'USER_BROWSING' });
                },
                resetSyncDedupe: () => {
                    clearPrependGuard();
                    get().internal.lastSyncIndex = -1;
                },
                beginPrependCompensation: (shift) => {
                    armPrependGuard();
                    if (!shift || shift.from === shift.to) {
                        return;
                    }
                    const internal = get().internal;
                    if (internal.currentListPosition === shift.from) {
                        internal.currentListPosition = shift.to;
                    }
                    if (internal.currentRefPosition === shift.from) {
                        internal.currentRefPosition = shift.to;
                    }
                    if (internal.lastSyncedPosition === shift.from) {
                        internal.lastSyncedPosition = shift.to;
                    }
                    if (internal.lastSyncIndex === shift.from) {
                        internal.lastSyncIndex = shift.to;
                    }
                    if (internal.deferredPosition === shift.from) {
                        internal.deferredPosition = shift.to;
                    }
                },
                refreshPrependGuard: () => {
                    armPrependGuard();
                },
                setHoldActive: (active: boolean) => {
                    const internal = get().internal;
                    if (internal.holdActive === active) {
                        return;
                    }
                    internal.holdActive = active;
                    if (active) {
                        // hold 期间排队中的同步算的是 hold 之前的位置，一并作废
                        internal.syncPending = false;
                        cancelPendingTimers();
                    }
                },
            };
        }
    )
);
export default useSubtitleScroll;

const subtitleScrollStore = useSubtitleScroll;

export function useSubtitleScrollState<T>(
    selector: (s: SubtitleScrollState & SubtitleScrollActions) => T,
    equalityFn?: (a: T, b: T) => boolean
): T {
    return useStoreWithEqualityFn(subtitleScrollStore, selector, equalityFn);
}
