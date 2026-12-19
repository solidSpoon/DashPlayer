import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { VirtuosoHandle } from 'react-virtuoso';
import useSubtitleScroll from '../useSubtitleScroll';
import { measureSubtitleBoundary } from '../useBoundary';

/** 构造 rect 固定的 mock 字幕行 */
const mockRow = (top: number, bottom: number) =>
    ({
        getBoundingClientRect: () => ({ top, bottom }),
    }) as unknown as HTMLDivElement;

/** 构造带 spy 的 mock Virtuoso 实例 */
const mockVirtuoso = () => {
    const scrollToIndex = vi.fn();
    const scrollBy = vi.fn();
    return {
        scrollToIndex,
        scrollBy,
        handle: { scrollToIndex, scrollBy } as unknown as VirtuosoHandle,
    };
};

/** 重置滚动状态机到干净的 NORMAL 态 */
const resetStore = () => {
    useSubtitleScroll.setState({
        scrollState: 'NORMAL',
        readBoundary: () => ({ top: 50, bottom: 500, scale: 1 }),
        internal: {
            virtuoso: null,
            currentListPosition: -1,
            currentRefPosition: -1,
            scrollStatusTimer: undefined,
            scrollTopTimer: undefined,
            currentRef: null,
            visibleRange: [0, 10],
            deferredPosition: -1,
            lastSyncedPosition: -1,
            lastSyncIndex: -1,
            syncPending: false,
            interrupted: false,
            holdActive: false,
            compensatingPrepend: false,
            compensateTimer: undefined,
        },
    });
};

describe('useSubtitleScroll', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        resetStore();
    });

    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
    });

    it('用户滚动导致当前句越界时，进入浏览态停止自动跟读', () => {
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                currentRefPosition: 2,
                currentRef: mockRow(20, 45), // 顶部越界（安全上界 50）
            },
        });

        useSubtitleScroll.getState().onScrolling();

        expect(useSubtitleScroll.getState().scrollState).toBe('USER_BROWSING');
    });

    it('浏览态下当前句回到安全边界内时，恢复跟读', () => {
        useSubtitleScroll.setState({
            scrollState: 'USER_BROWSING',
            internal: {
                ...useSubtitleScroll.getState().internal,
                currentRefPosition: 2,
                currentRef: mockRow(100, 140),
            },
        });

        useSubtitleScroll.getState().onScrolling();
        vi.advanceTimersByTime(200);

        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');
    });

    it('自动滚动期间收到用户输入时立即中断进入浏览态，并跳过一拍滚动事件', () => {
        useSubtitleScroll.setState({ scrollState: 'AUTO_SCROLLING' });

        useSubtitleScroll.getState().onUserInterrupt();

        expect(useSubtitleScroll.getState().scrollState).toBe('USER_BROWSING');
        expect(useSubtitleScroll.getState().internal.interrupted).toBe(true);

        // 中断后动画残余的第一个 scroll 事件应被吞掉，不触发状态翻转
        useSubtitleScroll.getState().onScrolling();
        expect(useSubtitleScroll.getState().internal.interrupted).toBe(false);
        expect(useSubtitleScroll.getState().scrollState).toBe('USER_BROWSING');
    });

    it('目标行尚未渲染的远距离向下跳转，直接按 end 对齐', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                visibleRange: [0, 4], // 目标行 8 在渲染范围外
                currentListPosition: 2,
                currentRefPosition: 2,
                currentRef: mockRow(100, 140),
                lastSyncedPosition: 2,
            },
        });

        useSubtitleScroll.getState().syncIntoView(8);

        expect(virtuoso.scrollToIndex).toHaveBeenCalledWith(
            expect.objectContaining({ index: 8, align: 'end' })
        );
        expect(virtuoso.scrollBy).not.toHaveBeenCalled();
    });

    it('远距离向上切句时按 start 对齐到顶部', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                visibleRange: [6, 10], // 目标行 3 在渲染范围外
                currentListPosition: 8,
                currentRefPosition: 8,
                currentRef: mockRow(100, 140),
                lastSyncedPosition: 8,
            },
        });

        useSubtitleScroll.getState().syncIntoView(3);

        expect(virtuoso.scrollToIndex).toHaveBeenCalledWith(
            expect.objectContaining({ index: 3, align: 'start' })
        );
    });

    it('切句后 ref 晚于 effect 一拍时先等待，ref 刷新后按实测位置判定而不远跳', () => {
        const virtuoso = mockVirtuoso();
        // 当前句 5 在边界内，切到相邻的 6：effect 先触发，ref 仍指向旧行
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(100, 140),
                lastSyncedPosition: 5,
            },
        });

        useSubtitleScroll.getState().syncIntoView(6);

        // 行 6 在渲染范围内：只登记延迟，不做远跳
        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
        expect(virtuoso.scrollBy).not.toHaveBeenCalled();

        // Virtuoso 行重渲染完成，ref 刷新到新行（新行仍在边界内）
        useSubtitleScroll.getState().updateCurrentRef(mockRow(150, 190), 6);
        vi.advanceTimersByTime(0);

        // 实测在边界内，不产生任何滚动
        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
        expect(virtuoso.scrollBy).not.toHaveBeenCalled();
    });

    it('延迟一拍后 ref 仍未就绪（行真未渲染），退化为远距离跳转', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                visibleRange: [0, 10],
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(100, 140),
                lastSyncedPosition: 5,
            },
        });

        useSubtitleScroll.getState().syncIntoView(6);
        // ref 始终未刷新，延迟超时后按远跳处理
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollToIndex).toHaveBeenCalledWith(
            expect.objectContaining({ index: 6, align: 'end' })
        );
    });

    it('向下播放触底时两阶段编排：先最小距离钉住下边界，停歇后平滑归顶', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(600, 640), // 底部越界（安全下界 500）
                lastSyncedPosition: 4,
            },
        });

        useSubtitleScroll.getState().syncIntoView(5);

        // 第一阶段：瞬移 140px 把行底边钉到下边界
        expect(virtuoso.scrollBy).toHaveBeenCalledWith({ top: 140 });
        expect(useSubtitleScroll.getState().scrollState).toBe('AUTO_SCROLLING');
        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();

        // 第二阶段：停歇 250ms 后平滑滚动到顶部
        vi.advanceTimersByTime(250);
        expect(virtuoso.scrollToIndex).toHaveBeenCalledWith(
            expect.objectContaining({ index: 5, align: 'start', behavior: 'smooth' })
        );
    });

    it.each([0.5, 0.625, 1])('缩放到 %s 倍时，触底只滚到安全边界，停下后再平滑归顶', (scale) => {
        const container = document.createElement('div');
        const row = document.createElement('div');
        const top = 180;
        Object.defineProperty(container, 'offsetHeight', { value: 500 });
        container.getBoundingClientRect = () => new DOMRect(0, top, 200, 500 * scale);
        row.getBoundingClientRect = () => new DOMRect(0, top + (576 - container.scrollTop) * scale, 200, 40 * scale);
        const virtuoso = mockVirtuoso();
        virtuoso.scrollBy.mockImplementation(({ top: distance }) => {
            container.scrollTop += distance;
        });
        useSubtitleScroll.setState({
            readBoundary: () => measureSubtitleBoundary(container),
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: row,
                lastSyncedPosition: 4,
            },
        });

        useSubtitleScroll.getState().syncIntoView(5);

        expect(container.scrollTop).toBe(140);
        expect(row.getBoundingClientRect().bottom).toBe(top + (500 - 24) * scale);
        vi.advanceTimersByTime(249);
        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(virtuoso.scrollToIndex).toHaveBeenCalledWith(
            expect.objectContaining({ index: 5, align: 'start', behavior: 'smooth' })
        );
    });

    it('播放器从小窗恢复后，切到可见的下一句或上一句都不滚动', () => {
        const virtuoso = mockVirtuoso();
        let bounds = { top: 350, bottom: 600, scale: 0.5 };
        useSubtitleScroll.getState().setBoundaryReader(() => bounds);
        bounds = { top: 50, bottom: 700, scale: 1 };
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(100, 140),
                lastSyncedPosition: 4,
            },
        });

        useSubtitleScroll.getState().syncIntoView(5);
        useSubtitleScroll.getState().updateCurrentRef(mockRow(160, 200), 6);
        vi.advanceTimersByTime(0);
        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');
        useSubtitleScroll.getState().updateCurrentRef(mockRow(100, 140), 5);
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
        expect(virtuoso.scrollBy).not.toHaveBeenCalled();
        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');
    });

    it('列表重排重新绑定后，不把用户滚开的位置拉回当前句', () => {
        const virtuoso = mockVirtuoso();
        // 行已经因译文开关变化而变矮，当前句被顶到上边界之上（用户看的是另一段内容）
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(20, 60),
                lastSyncedPosition: 5,
                lastSyncIndex: 5, // 当前句此前已经同步到位
            },
        });

        // 重排时列表句柄和行节点会先后重新绑定，当前句没有改变。
        useSubtitleScroll.getState().setVirtuoso(null);
        useSubtitleScroll.getState().setVirtuoso(virtuoso.handle);
        useSubtitleScroll.getState().updateCurrentRef(mockRow(20, 60), 5);
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
        expect(virtuoso.scrollBy).not.toHaveBeenCalled();
        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');
    });

    it('重排引发的同一行回调不推进「上次同步下标」', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(20, 60),
                lastSyncedPosition: 5,
                lastSyncIndex: 5,
            },
        });

        useSubtitleScroll.getState().updateCurrentRef(mockRow(20, 60), 5);
        useSubtitleScroll.getState().updateCurrentRef(mockRow(20, 60), 5);
        vi.advanceTimersByTime(0);

        expect(useSubtitleScroll.getState().internal.lastSyncIndex).toBe(5);
        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
    });

    it('句子真的换了（目标行下标变化）时照常同步', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(600, 640), // 已越出下边界，需要追
                lastSyncedPosition: 4,
                lastSyncIndex: 4,
            },
        });

        // 切到下一句：目标下标 5 与上次同步的 4 不同，应当照常同步
        useSubtitleScroll.getState().updateCurrentRef(mockRow(600, 640), 5);
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollBy).toHaveBeenCalledWith({ top: 140 });
        expect(useSubtitleScroll.getState().internal.lastSyncIndex).toBe(5);
    });

    it('换掉字幕列表后重置去重记忆，同一行下标仍会同步', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 3,
                currentRefPosition: 3,
                currentRef: mockRow(600, 640),
                lastSyncedPosition: -1,
                lastSyncIndex: 3, // 上一条视频里同一下标同步过
            },
        });

        // 换视频：新列表里下标 3 是另一句，重排回调必须能重新同步
        useSubtitleScroll.getState().resetSyncDedupe();
        useSubtitleScroll.getState().updateCurrentRef(mockRow(600, 640), 3);
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollBy).toHaveBeenCalledWith({ top: 140 });
        expect(useSubtitleScroll.getState().internal.lastSyncIndex).toBe(3);
    });

    it('浏览态下同一行重挂 ref 不会在恢复跟读后被同步回当前句', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            scrollState: 'USER_BROWSING',
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(600, 640), // 用户滚开时当前句在下边界之外
                lastSyncedPosition: 5,
                lastSyncIndex: -1, // 浏览态期间从未同步过
            },
        });

        // 切换译文后行高变小，当前句被推进安全边界内：这里自动恢复跟读
        useSubtitleScroll.getState().updateCurrentRef(mockRow(100, 140), 5);
        vi.advanceTimersByTime(150);
        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');

        // Virtuoso 重排后重挂同一行的 ref：目标下标没变，不能把用户滚到的位置拉回当前句
        useSubtitleScroll.getState().updateCurrentRef(mockRow(600, 640), 5);
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
        expect(virtuoso.scrollBy).not.toHaveBeenCalled();
    });

    it('浏览态下切到新句子仍会恢复跟读并同步新目标', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            scrollState: 'USER_BROWSING',
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(600, 640),
                lastSyncedPosition: 5,
                lastSyncIndex: 5,
            },
        });

        // 播放推进到下一句且新句已在边界内：仍应恢复跟读
        useSubtitleScroll.getState().updateCurrentRef(mockRow(100, 140), 6);
        vi.advanceTimersByTime(150);
        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');

        // 再切一句（下标又变）：目标变了，照常同步
        useSubtitleScroll.getState().updateCurrentRef(mockRow(600, 640), 7);
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollBy).toHaveBeenCalledWith({ top: 140 });
        expect(useSubtitleScroll.getState().internal.lastSyncIndex).toBe(7);
    });

    it('增量头插平移当前句下标后，重挂当前行 ref 不会误触发切句滚动', () => {
        const virtuoso = mockVirtuoso();
        useSubtitleScroll.setState({
            internal: {
                ...useSubtitleScroll.getState().internal,
                virtuoso: virtuoso.handle,
                currentListPosition: 5,
                currentRefPosition: 5,
                currentRef: mockRow(100, 140),
                lastSyncedPosition: 5,
                lastSyncIndex: 5,
            },
        });

        // 头部插入 8 条句子后，原第 5 句顺移到下标 13（即使暂被挤出下界等待头插补偿）
        useSubtitleScroll.getState().beginPrependCompensation({ from: 5, to: 13 });
        useSubtitleScroll.getState().updateCurrentRef(mockRow(600, 640), 13);
        vi.advanceTimersByTime(0);

        expect(virtuoso.scrollToIndex).not.toHaveBeenCalled();
        expect(virtuoso.scrollBy).not.toHaveBeenCalled();
        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');
        expect(useSubtitleScroll.getState().internal.lastSyncIndex).toBe(13);
        expect(useSubtitleScroll.getState().internal.lastSyncedPosition).toBe(13);
    });

    it('头插补偿保护窗口内的滚动事件不影响原有滚动状态，窗口结束后恢复正常越界判定', () => {
        useSubtitleScroll.setState({
            scrollState: 'NORMAL',
            internal: {
                ...useSubtitleScroll.getState().internal,
                currentRefPosition: 10,
                currentRef: mockRow(600, 640), // 越界（安全下界 500）
            },
        });

        useSubtitleScroll.getState().beginPrependCompensation();
        useSubtitleScroll.getState().onScrolling();
        expect(useSubtitleScroll.getState().scrollState).toBe('NORMAL');

        // 浏览态下同样不会被误清掉或干扰
        useSubtitleScroll.setState({
            scrollState: 'USER_BROWSING',
            internal: {
                ...useSubtitleScroll.getState().internal,
                currentRefPosition: 10,
                currentRef: mockRow(100, 140), // 边界内
            },
        });
        useSubtitleScroll.getState().refreshPrependGuard();
        useSubtitleScroll.getState().onScrolling();
        vi.advanceTimersByTime(200);
        expect(useSubtitleScroll.getState().scrollState).toBe('USER_BROWSING');

        // 保护窗口结束，再出现越界滚动时恢复正常状态机判定
        useSubtitleScroll.setState({
            scrollState: 'NORMAL',
            internal: {
                ...useSubtitleScroll.getState().internal,
                currentRefPosition: 10,
                currentRef: mockRow(600, 640),
            },
        });
        useSubtitleScroll.getState().onScrolling();
        expect(useSubtitleScroll.getState().scrollState).toBe('USER_BROWSING');
    });

    it('头插补偿保护窗口内用户主动输入中断会立刻解除保护，随后越界滚动正常进入浏览态', () => {
        useSubtitleScroll.setState({
            scrollState: 'NORMAL',
            internal: {
                ...useSubtitleScroll.getState().internal,
                currentRefPosition: 10,
                currentRef: mockRow(600, 640),
            },
        });

        useSubtitleScroll.getState().beginPrependCompensation();
        expect(useSubtitleScroll.getState().internal.compensatingPrepend).toBe(true);

        useSubtitleScroll.getState().onUserInterrupt();
        expect(useSubtitleScroll.getState().internal.compensatingPrepend).toBe(false);

        useSubtitleScroll.getState().onScrolling();
        expect(useSubtitleScroll.getState().scrollState).toBe('USER_BROWSING');
    });
});
