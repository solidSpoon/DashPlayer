/**
 * 管理收藏句子的播放上下文、收藏状态和片段翻译缓存。
 */
import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import useFile from '@/fronted/features/file-browser/fileStore';
import { swrApiMutate } from '@/fronted/lib/swr-util';
import type { Nullable } from '@/common/types/Types';
import StrUtil from '@/common/utils/str-util';
import TransHolder from '@/common/utils/TransHolder';
import type { ClipMeta, OssBaseMeta } from '@/common/types/clipMeta';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { favouriteApi } from '@/fronted/features/favourite/favouriteApi';

/**
 * 收藏片段的播放请求信息。
 */
export interface PlayInfo {
  /** 收藏片段元数据。 */
  video: ClipMeta & OssBaseMeta;
  /** 起播时间（秒）。 */
  time: number;
  /** 触发时间戳，用于同片段内重复点播时区分新请求。 */
  timeUpdated: number;
  /** 目标句子在片段中的索引（可选）。 */
  sentenceIndex?: number;
}

type UseFavouriteClipState = {
  /** 当前正在预览/播放的收藏片段（离开收藏页时清空）。 */
  playInfo: PlayInfo | null;
  /** 字幕行收藏状态缓存（键为 `srtHash::=::index`）。 */
  lineClip: Map<string, boolean>;
  /** 当前片段句子的翻译缓存。 */
  transMap: TransHolder<string>;
};
type UseFavouriteClipActions = {
  /** 设置当前播放的收藏片段；传 `null` 清空选中态。 */
  setPlayInfo: (playInfo: PlayInfo | null) => void;
  /** 切换主播放器当前聚焦句子的收藏状态。 */
  changeCurrentLineClip: () => Promise<void>;
  /** 删除指定收藏片段并刷新列表与本地状态。 */
  deleteClip: (key: string) => Promise<void>;
};

/**
 * 构造字幕行在收藏状态缓存中的键名。
 *
 * @param srtKey 字幕哈希。
 * @param indexInSrt 句子索引。
 * @returns 缓存键名。
 */
export const mapClipKey = (srtKey: Nullable<string>, indexInSrt: number) => `${srtKey}::=::${indexInSrt}`;

const useFavouriteClip = create(
  subscribeWithSelector<UseFavouriteClipState & UseFavouriteClipActions>((set, get) => ({
    playInfo: null,
    lineClip: new Map(),
    transMap: TransHolder.from(new Map()),
    setPlayInfo: (playInfo: PlayInfo | null) => {
      set({ playInfo });
    },
    changeCurrentLineClip: async () => {
      // 使用当前播放器聚焦句子作为收藏切换的目标。
      const currentSentence = usePlayer.getState().currentSentence;
      const videoPath = useFile.getState().videoPath;
      const srtHash = useFile.getState().srtHash;
      if (!videoPath || !srtHash || !currentSentence) {
        return;
      }
      const key = mapClipKey(srtHash, currentSentence.index);
      let exists = get().lineClip.get(key);
      if (exists === undefined) {
        exists = await favouriteApi
          .exists({
            srtKey: srtHash,
            linesInSrt: [currentSentence.index]
          })
          .then((map) => map.get(currentSentence.index) ?? false);
      }
      set((state) => {
        const lineClip = new Map(state.lineClip);
        lineClip.set(key, !exists);
        return { lineClip };
      });
      if (exists) {
        await favouriteApi.cancelAdd({ srtKey: srtHash, indexInSrt: currentSentence?.index });
      } else {
        await favouriteApi.add({
          videoPath,
          srtKey: srtHash,
          indexInSrt: currentSentence?.index
        });
      }
    },
    deleteClip: async (key: string) => {
      await favouriteApi.delete(key);
      await swrApiMutate('favorite-clips/search');
      set((state) => ({
        playInfo: state.playInfo?.video.key === key ? null : state.playInfo,
        // 片段删除后清空行级收藏缓存，避免主播放器侧字幕仍显示旧的已收藏书签。
        lineClip: new Map(),
      }));
    }
  }))
);

/**
 * 切换收藏片段时只请求尚未处理的原文，空译文也算已处理。退出播放后清空本次结果。
 */
useFavouriteClip.subscribe(
  (s) => s.playInfo?.video.clip_content,
  async (clipContent) => {
    if (!clipContent) {
      useFavouriteClip.setState({
        transMap: TransHolder.from(new Map())
      });
      return;
    }
    getRendererLogger('useFavouriteClip').debug('clip content translation', { clipContent });
    const currentHolder = useFavouriteClip.getState().transMap;
    const param = clipContent
      .filter((s) => StrUtil.isNotBlank(s.contentEn))
      .filter((s) => currentHolder.get(s.contentEn) === undefined)
      .map((s) => s.contentEn);
    getRendererLogger('useFavouriteClip').debug('clip content translation param', { param });

    if (param.length === 0) return;

    const transHolder = TransHolder.from(await favouriteApi.translate(param));
    useFavouriteClip.setState({
      transMap: transHolder.merge(currentHolder)
    });
  }
);

export default useFavouriteClip;
