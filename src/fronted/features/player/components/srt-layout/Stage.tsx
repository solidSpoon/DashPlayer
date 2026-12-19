import React, { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';

import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import PlayerEngine from '@/fronted/features/player/components/PlayerEngine';
import { usePlayerState } from '@/fronted/features/player/playerState';
import useTranslation from '@/fronted/features/player/translationStore';
import useLayout from '@/fronted/hooks/useLayout';
import PlaybackControlBar from './ControlBar';
import HardsubMask from '@/fronted/features/player/components/HardsubMask';
import FullscreenSubtitleOverlay from '@/fronted/features/player/components/subtitles/FullscreenSubtitleOverlay';
import DubbingStageController from '@/fronted/features/player/dubbing/components/DubbingStageController';
import { cn } from '@/fronted/lib/utils';

type PlaybackStageProps = {
    className?: string;
    onReady?: () => void;
    onEnded?: () => void;
    onProvideVideoElement?: (video: HTMLVideoElement | null) => void;
};

/**
 * 三种播放布局共用当前句的翻译请求。只跟随实际播放句和翻译配置，
 * 拖动预览、切换布局或收到译文时不重复请求，也不让视频组件跟着切句重绘。
 */
function SubtitleTranslationDemand() {
    const fileHash = usePlayerState((s) => s.currentSentence?.fileHash);
    const index = usePlayerState((s) => s.currentSentence?.index);
    const activeFileHash = useTranslation((s) => s.activeFileHash);
    const engine = useTranslation((s) => s.engine);
    const openAiMode = useTranslation((s) => s.openAiMode);
    const requestTranslation = useTranslation((s) => s.requestTranslation);

    useEffect(() => {
        if (engine === 'none' || !fileHash || activeFileHash !== fileHash || index === undefined) return;
        requestTranslation(fileHash, index);
    }, [fileHash, index, activeFileHash, engine, openAiMode, requestTranslation]);

    return null;
}

/** 有播放源时挂载播放引擎和共用控制器，按布局展示视频控件。 */
export default function PlaybackStage({ className, onReady, onEnded, onProvideVideoElement }: PlaybackStageProps): ReactElement {
    const {
        src,
        hasSource
    } = usePlayerState(
        (state) => ({
            src: state.src,
            hasSource: !!state.src
        }),
        shallow
    );

    const videoElementRef = useRef<HTMLVideoElement | null>(null);
    // 视频元素本身（不只是 ref）也要交给遮挡带：它要读 videoWidth / videoHeight 对齐真实画面
    const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);

    const fullScreen = useLayout((s) => s.fullScreen);
    const podcastMode = useLayout((s) => s.podcastMode);

    // 监听实际源标识：源切换（含同类型源之间）时重置就绪状态
    useEffect(() => {
        videoElementRef.current = null;
    }, [src]);

    const handleProvideVideoElement = useCallback((video: HTMLVideoElement | null) => {
        videoElementRef.current = video;
        setVideoElement(video);
        onProvideVideoElement?.(video);
    }, [onProvideVideoElement]);

    const handlePlayerReady = useCallback(() => {
        onReady?.();
    }, [onReady]);

    const handlePlayerEnded = useCallback(() => {
        onEnded?.();
    }, [onEnded]);

    if (!hasSource) {
        return <div />;
    }

    return (
        <div className={cn('w-full h-full relative bg-transparent transition-colors duration-300', className)}>
            <div className="w-full h-full relative flex items-center justify-center">
                {/* 视频核心播放引擎 */}
                <PlayerEngine
                    width="100%"
                    height="100%"
                    className="w-full h-full absolute top-0 left-0"
                    onReady={handlePlayerReady}
                    onEnded={handlePlayerEnded}
                    onProvideVideoElement={handleProvideVideoElement}
                />

                {/* 硬字幕遮挡：只盖画面，不进入视频层的点击链路 */}
                {!podcastMode && <HardsubMask video={videoElement} />}

                {!fullScreen && !podcastMode && (
                    <PlaybackControlBar
                        onTimeChange={(time) => playerActions.seekTo({ time })}
                        className="absolute left-0"
                    />
                )}
                {fullScreen && !podcastMode && <FullscreenSubtitleOverlay />}

                <SubtitleTranslationDemand />

                {/* 配音控制器：快捷键监听与配音清单加载，无 UI */}
                <DubbingStageController />
            </div>
        </div>
    );
}

PlaybackStage.defaultProps = {
    className: ''
};
