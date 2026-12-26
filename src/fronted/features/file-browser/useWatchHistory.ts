import useSWR, { useSWRConfig } from 'swr';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import { apiPath } from '@/fronted/lib/swr-util';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { fileBrowserApi } from './fileBrowserApi';

const logger = getRendererLogger('WatchHistory');

/** 立即展示索引并在同步后刷新原路径。已有指定影片时可停用列表请求。 */
export function useWatchHistory(folder = '', enabled = true) {
    const { mutate } = useSWRConfig();
    const key = [apiPath('watch-history/list'), folder] as const;
    const list = useSWR(enabled ? key : null, () => fileBrowserApi.listWatchHistory(folder));
    const refresh = useSWR(enabled ? [apiPath('watch-history/refresh'), folder] : null, async () => {
        await fileBrowserApi.refreshWatchHistory(folder);
        await mutate(key);
        return true;
    }, {
        shouldRetryOnError: false,
        onError: error => logger.warn('刷新观看目录失败', { error }),
    });
    return { data: list.data, error: list.error ?? refresh.error };
}

/** 行进入视口时校验时长和预览路径，保留原播放进度和目录标识。 */
export function useHistoryPreview(item: WatchHistoryVO, visible: boolean): WatchHistoryVO;
/** 尚未选定最近观看项时不发起请求。 */
export function useHistoryPreview(item: WatchHistoryVO | undefined, visible: boolean): WatchHistoryVO | undefined;
/** 预览按记录共享，离屏后停止刷新。 */
export function useHistoryPreview(item: WatchHistoryVO | undefined, visible: boolean) {
    const { data } = useSWR(visible && item ? [apiPath('watch-history/preview'), item.id] : null,
        ([, id]) => fileBrowserApi.previewWatchHistory(id), {
            shouldRetryOnError: false,
            onError: error => logger.warn('读取观看预览失败', { id: item?.id, error }),
        });
    return item && data ? { ...item, ...data } : item;
}
