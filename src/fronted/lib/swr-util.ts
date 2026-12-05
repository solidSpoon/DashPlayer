import {mutate} from 'swr';
import type { ApiMap } from '@/common/api/api-def';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('swr-util');

export const SWR_KEY = {
    PLAYER_P: 'PLAYER_P_SWR',
    WATCH_PROJECT_LIST: 'WATCH_PROJECT_LIST_SWR',
    WATCH_PROJECT_DETAIL: 'WATCH_PROJECT_DETAIL_SWR',
    SPLIT_VIDEO_THUMBNAIL: 'SPLIT_VIDEO_THUMBNAIL_SWR',
    WINDOW_SIZE: 'WINDOW_SIZE_SWR',
    TRANSCRIPTION_TASKS: 'TRANSCRIPTION_TASKS_SWR',
    REPAIR_GROUPS: 'REPAIR_GROUPS_SWR',
    REPAIR_REPAIRED: 'REPAIR_REPAIRED_SWR',
}

/**
 * 按前缀或首元素匹配并触发 SWR 缓存刷新。
 * @param swrKey 目标缓存键前缀。
 */
export const swrMutate = async (swrKey: string) => {
    let matchedCount = 0;
    await mutate(
        (key) => {
            const matched = typeof key === 'string'
                ? key.startsWith(swrKey)
                : Array.isArray(key) && key.length > 0 && key[0] === swrKey;
            if (matched) {
                matchedCount += 1;
            }
            return matched;
        },
        (currentData) => currentData,
        { revalidate: true },
    );
    logger.debug('SWR mutate completed', { swrKey, matchedCount });
};

export const swrApiMutate = async<K extends keyof ApiMap> (path: K) => {
    await swrMutate(path);
}

export const apiPath = <K extends keyof ApiMap>(p: K) => {
    return p;
}
