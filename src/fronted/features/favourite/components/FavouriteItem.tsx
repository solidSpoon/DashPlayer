import useFavouriteClip from '@/fronted/features/favourite/favouriteStore';
import { usePlayer } from '@/fronted/features/player/playerStore';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/fronted/lib/utils';
import UrlUtil from '@/common/utils/UrlUtil';
import { Button } from '@/fronted/components/ui/button';
import { Trash2, Play } from 'lucide-react';
import type { ClipMeta, OssBaseMeta, ClipSrtLine } from '@/common/types/clipMeta';

/**
 * 收藏片段列表单条卡片：展示封面、上下文句子与删除操作。
 */
const FavouriteItem = ({ item }: { item: OssBaseMeta & ClipMeta }) => {
  const { t } = useTranslation('common');
  const isCurrentPlaying = useFavouriteClip((state) => state.playInfo?.video.key === item.key);
  const setPlayInfo = useFavouriteClip((state) => state.setPlayInfo);
  const deleteClip = useFavouriteClip((state) => state.deleteClip);

  // 仅当前正在播放的条目订阅句子索引变化，避免切句时整张收藏列表重渲染。
  const currentSentenceIndex = usePlayer((state) => (
    isCurrentPlaying ? (state.currentSentence?.index ?? -1) : -1
  ));
  const lines: ClipSrtLine[] = item.clip_content ?? [];

  /**
   * 从指定句子位置开始播放当前收藏片段。
   */
  const playAtLine = (sentenceIndex: number, start: number) => {
    setPlayInfo({
      video: item,
      time: start,
      timeUpdated: Date.now(),
      sentenceIndex,
    });
  };

  /**
   * 从这段收藏的第一句开始播放。
   */
  const playFromBeginning = () => {
    playAtLine(0, lines[0]?.start ?? 0);
  };

  // 提取纯文件名，避免显示过长且杂乱的绝对路径
  const displayName = item.video_name ? item.video_name.split('/').pop()?.replace(/\.[^/.]+$/, '') || item.video_name : '';

  return (
    <div
      className={cn(
        'group relative flex items-start gap-3.5 px-3 py-3 rounded-xl transition-colors duration-150 select-text',
        isCurrentPlaying ? 'saved-current' : 'hover:bg-muted/50'
      )}
    >
      {/* 缩略图区域 */}
      <div
        role="button"
        tabIndex={0}
        aria-label={t('player:favouritePlayer.play') + ' · ' + displayName}
        onClick={playFromBeginning}
        onKeyDown={(event) => {
          // role="button" 要有键盘等价操作：Enter / 空格触发，空格要拦住页面滚动
          if (event.key !== 'Enter' && event.key !== ' ') {
            return;
          }
          event.preventDefault();
          playFromBeginning();
        }}
        className="relative flex flex-col saved-thumbnail shrink-0 aspect-video rounded-lg overflow-hidden bg-muted cursor-pointer"
      >
        <img
          className="w-full h-full object-cover"
          src={UrlUtil.toUrl(item.baseDir, item.thumbnail_file)}
          alt=""
          loading="lazy"
        />
        {/* 轻量播放指示标记（仅在当前播放中或鼠标悬停在封面上时轻微显现） */}
        <div className={cn(
          'absolute inset-0 bg-black/20 flex items-center justify-center transition-opacity',
          isCurrentPlaying ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        )}>
          <div className="size-7 rounded-full bg-black/55 text-white flex items-center justify-center">
            <Play className="w-3 h-3 ml-0.5 fill-current" />
          </div>
        </div>
      </div>

      {/* 文本内容与信息 */}
      <div className="min-w-0 flex-1 flex flex-col justify-between self-stretch gap-1.5">
        {/* 字幕上下文段落 */}
        <div className="text-[13px] leading-relaxed cursor-pointer [overflow-wrap:anywhere]">
          {lines.map((contextLine: ClipSrtLine, index) => {
            const isHighlight = isCurrentPlaying && index === currentSentenceIndex;
            return (
              <span
                key={`${item.key}-${index}`}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') {
                    return;
                  }
                  e.preventDefault();
                  playAtLine(index, contextLine.start);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  playAtLine(index, contextLine.start);
                }}
                className={cn(
                  'rounded-sm transition-colors hover:underline underline-offset-4',
                  contextLine.isClip
                    ? 'block my-1 first:mt-0 last:mb-0 text-base font-semibold leading-snug text-foreground'
                    : 'mr-1 text-muted-foreground hover:text-foreground',
                  isHighlight && 'text-foreground underline decoration-foreground/35'
                )}
              >
                {contextLine.contentEn}
              </span>
            );
          })}
        </div>

        {/* 底部元数据栏与操作 */}
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground/70">
          <div className="flex items-center gap-1.5 min-w-0 flex-1 truncate">
            <span className="shrink-0">{new Date(item.created_at).toLocaleDateString()}</span>
            <span className="opacity-30">•</span>
            <span className="truncate text-muted-foreground/60" title={item.video_name}>{displayName}</span>
          </div>

          <Button
            variant="ghost"
            size="icon"
            aria-label={t('deleteClip')}
            className="h-5 w-5 text-muted-foreground/50 hover:text-destructive hover:bg-destructive/10 rounded shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
            onClick={(e) => {
              e.stopPropagation();
              void deleteClip(item.key);
            }}
          >
            <Trash2 className="w-3 h-3" />
          </Button>
        </div>
      </div>
    </div>
  );
};

export default FavouriteItem;
