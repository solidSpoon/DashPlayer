import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlayerState } from '@/fronted/features/player/playerState';
import { usePlayer } from '@/fronted/features/player/playerStore';
import { playerActions } from '@/fronted/features/player/components/PlayerActions';
import { useVocabularyState } from '@/fronted/features/player/vocabularyStore';
import { playerApi } from '@/fronted/features/player/playerApi';
import { videoLearningApi } from '@/fronted/features/video-learning/videoLearningApi';
import type { VideoClip } from '@/fronted/features/video-learning/types';
import type { ClipVocabularyEntry } from '@/common/contracts/video-learning';
import type { Sentence } from '@/common/types/SentenceC';
import type { SentenceStruct } from '@/common/types/SentenceStruct';
import { clipLinesToSentences } from '@/common/utils/subtitle';
import UrlUtil from '@/common/utils/UrlUtil';

/** 句法结构与词汇解析缓存上限，避免长期浏览后内存无限膨胀。 */
const PANE_CLIP_CACHE_LIMIT = 50;

/**
 * 写入有界 LRU Map：超出上限时淘汰最早加入的键。
 */
function setBoundedCacheEntry<V>(cache: Map<string, V>, key: string, value: V): void {
    if (cache.has(key)) {
        cache.delete(key);
    }
    cache.set(key, value);
    if (cache.size > PANE_CLIP_CACHE_LIMIT) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) {
            cache.delete(oldestKey);
        }
    }
}

export interface UseClipPlayerSyncParams {
    clip: VideoClip | null;
    lineIdx: number;
    onLineIdxChange: (idx: number) => void;
    forcePlayKey?: number;
    onUserPlayStateChange?: (playing: boolean) => void;
}

/**
 * 封装词汇工坊主学习舞台的播放器同步逻辑：
 * - 媒体源加载与退出时还原主播放器循环模式；
 * - 目标句单句循环与上下文整段循环切换及快捷键回调；
 * - 有界缓存句法分词结构与词形映射（并在词表变化时自动失效词形缓存）。
 */
export function useClipPlayerSync({
    clip,
    lineIdx,
    onLineIdxChange,
    forcePlayKey,
    onUserPlayStateChange,
}: UseClipPlayerSyncParams) {
    const playing = usePlayerState((s) => s.playing);
    const currentSentence = usePlayerState((s) => s.currentSentence);
    const sentences = usePlayerState((s) => s.sentences);
    const singleRepeat = usePlayerState((s) => s.singleRepeat);

    const play = usePlayerState((s) => s.play);
    const pause = usePlayerState((s) => s.pause);
    const togglePlay = usePlayerState((s) => s.togglePlay);
    const seekToTarget = usePlayerState((s) => s.seekToTarget);
    const setAutoPause = usePlayerState((s) => s.setAutoPause);
    const setSingleRepeat = usePlayerState((s) => s.setSingleRepeat);
    const setSource = usePlayerState((s) => s.setSource);
    const loadSubtitles = usePlayerState((s) => s.loadSubtitles);
    const clearSubtitles = usePlayerState((s) => s.clearSubtitles);
    const repeatCurrent = usePlayerState((s) => s.repeatCurrent);

    const setVocabularyWords = useVocabularyState((s) => s.setVocabularyWords);
    const setVocabularyForms = useVocabularyState((s) => s.setVocabularyForms);
    const clearVocabularyWords = useVocabularyState((s) => s.clearVocabularyWords);

    const [structsByClipKey, setStructsByClipKey] = useState<Record<string, SentenceStruct[]>>({});
    const [resolvedVocabByClipKey, setResolvedVocabByClipKey] = useState<Record<string, ClipVocabularyEntry[]>>({});

    const playerReadyRef = useRef(false);
    const loadedSrcRef = useRef<string | null>(null);
    const pendingTargetRef = useRef<{ sentence: Sentence; time: number } | null>(null);
    const pendingHighlightRef = useRef<{ fileHash?: string; index: number } | null>(null);
    const autoPlayRef = useRef(false);
    const lastForcePlayKeyRef = useRef(forcePlayKey);
    const lineIdxRef = useRef(lineIdx);
    const structsCacheRef = useRef<Map<string, SentenceStruct[]>>(new Map());
    const resolvedVocabularyCacheRef = useRef<Map<string, ClipVocabularyEntry[]>>(new Map());
    const initialModesRef = useRef<{ singleRepeat: boolean; autoPause: boolean } | null>(null);
    const currentSentenceRef = useRef<Sentence | null>(currentSentence);

    useEffect(() => {
        lineIdxRef.current = lineIdx;
    }, [lineIdx]);

    useEffect(() => {
        currentSentenceRef.current = currentSentence;
    }, [currentSentence]);

    // 进入工坊时保存主播放器的循环偏好，离开时还原并释放媒体资源
    useEffect(() => {
        const initial = usePlayer.getState();
        initialModesRef.current = {
            singleRepeat: initial.singleRepeat,
            autoPause: initial.autoPause,
        };

        return () => {
            setSource(null);
            clearSubtitles();
            clearVocabularyWords();
            if (initialModesRef.current) {
                setSingleRepeat(initialModesRef.current.singleRepeat);
                setAutoPause(initialModesRef.current.autoPause);
            }
        };
    }, [setSource, clearSubtitles, clearVocabularyWords, setSingleRepeat, setAutoPause]);

    const queuePendingTarget = useCallback((sentence: Sentence | null | undefined) => {
        if (!sentence) {
            pendingTargetRef.current = null;
            pendingHighlightRef.current = null;
            return;
        }
        pendingTargetRef.current = { sentence, time: sentence.start };
        pendingHighlightRef.current = {
            fileHash: sentence.fileHash,
            index: sentence.index,
        };
    }, []);

    const applyPendingTarget = useCallback(() => {
        if (!pendingTargetRef.current) {
            return;
        }
        const target = pendingTargetRef.current;
        pendingHighlightRef.current = {
            fileHash: target.sentence.fileHash,
            index: target.sentence.index,
        };
        seekToTarget({ time: target.time, target: target.sentence, play: false });
        pendingTargetRef.current = null;
    }, [seekToTarget]);

    const handlePlayerReady = useCallback(() => {
        playerReadyRef.current = true;
        applyPendingTarget();
        if (autoPlayRef.current) {
            play();
            autoPlayRef.current = false;
        }
    }, [applyPendingTarget, play]);

    // 当片段或强制起播令牌变化时，加载媒体源并默认切回目标句单句循环
    useEffect(() => {
        if (clip) {
            const videoUrl = clip.videoPath ? UrlUtil.toUrl(clip.videoPath) : '';
            const isSameSource = loadedSrcRef.current === videoUrl && playerReadyRef.current;
            loadedSrcRef.current = videoUrl;
            setSource(videoUrl);
            setAutoPause(false);
            setSingleRepeat(true);

            const cachedStructs = structsCacheRef.current.get(clip.key) ?? null;
            const sentencesConverted = clipLinesToSentences(
                clip.clipContent,
                clip.videoPath,
                clip.key,
                cachedStructs ?? undefined,
            );
            loadSubtitles(sentencesConverted);

            const shouldAutoPlay = forcePlayKey !== undefined && forcePlayKey !== lastForcePlayKeyRef.current;
            lastForcePlayKeyRef.current = forcePlayKey;

            const desiredIndex = lineIdxRef.current ?? -1;
            let targetSentence: Sentence | null = null;
            if (desiredIndex >= 0 && desiredIndex < sentencesConverted.length) {
                targetSentence = sentencesConverted[desiredIndex];
            } else if (sentencesConverted.length > 0) {
                targetSentence = sentencesConverted[0];
                if (desiredIndex !== 0) {
                    onLineIdxChange(0);
                }
            }

            if (isSameSource && targetSentence) {
                pendingTargetRef.current = null;
                pendingHighlightRef.current = {
                    fileHash: targetSentence.fileHash,
                    index: targetSentence.index,
                };
                seekToTarget({ time: targetSentence.start, target: targetSentence, play: shouldAutoPlay });
            } else {
                playerReadyRef.current = false;
                autoPlayRef.current = shouldAutoPlay;
                if (!shouldAutoPlay) {
                    pause();
                }
                queuePendingTarget(targetSentence);
            }

            if (!cachedStructs && clip.clipContent.length > 0) {
                const clipKey = clip.key;
                let disposed = false;
                playerApi.parseTextStructs(clip.clipContent.map((line) => line.contentEn))
                    .then((structs) => {
                        setBoundedCacheEntry(structsCacheRef.current, clipKey, structs);
                        if (!disposed) {
                            setStructsByClipKey(Object.fromEntries(structsCacheRef.current));
                        }
                    })
                    .catch(() => {
                        // 句法结构解析失败时保留纯文本渲染，不阻断播放。
                    });
                return () => {
                    disposed = true;
                };
            }
        } else {
            loadedSrcRef.current = null;
            setSource(null);
            clearSubtitles();
            queuePendingTarget(null);
            playerReadyRef.current = false;
            autoPlayRef.current = false;
        }
    }, [
        clip,
        forcePlayKey,
        setSource,
        setAutoPause,
        setSingleRepeat,
        loadSubtitles,
        clearSubtitles,
        onLineIdxChange,
        queuePendingTarget,
        seekToTarget,
        pause,
    ]);

    // 解析并缓存当前片段的完整词形映射（用于高亮与挖空匹配）
    useEffect(() => {
        if (!clip) {
            return;
        }

        const baseVocabularyEntries = clip.vocabulary ?? [];
        const normalizedWords = baseVocabularyEntries
            .map((entry) => entry.word?.toLowerCase().trim())
            .filter((word): word is string => Boolean(word));
        const cacheKey = `${clip.key}::${normalizedWords.join(',')}`;
        if (normalizedWords.length === 0 || resolvedVocabularyCacheRef.current.has(cacheKey)) {
            return;
        }

        const clipKey = clip.key;
        let disposed = false;
        videoLearningApi.resolveClipVocabulary(clip.clipContent, normalizedWords)
            .then((result) => {
                if (!result.success || disposed) {
                    return;
                }
                setBoundedCacheEntry(resolvedVocabularyCacheRef.current, cacheKey, result.data);
                setResolvedVocabByClipKey((prev) => ({ ...prev, [clipKey]: result.data }));
            })
            .catch(() => {
                // 保持基础词高亮即可，失败时不覆盖已有数据。
            });

        return () => {
            disposed = true;
        };
    }, [clip]);

    // 同步当前片段完整词汇高亮表
    useEffect(() => {
        if (!clip) {
            clearVocabularyWords();
            return;
        }

        const entries = resolvedVocabByClipKey[clip.key] ?? (clip.vocabulary ?? []);
        const baseWords: string[] = [];
        const formMap: Record<string, string> = {};
        entries.forEach((entry) => {
            const word = entry.word?.toLowerCase().trim();
            if (!word) return;
            if (!baseWords.includes(word)) {
                baseWords.push(word);
            }
            (entry.matchedForms || []).forEach((form) => {
                const normalizedForm = form?.toLowerCase().trim();
                if (normalizedForm) {
                    formMap[normalizedForm] = word;
                }
            });
        });

        setVocabularyWords(baseWords);
        setVocabularyForms(formMap);
    }, [clip, resolvedVocabByClipKey, setVocabularyWords, setVocabularyForms, clearVocabularyWords]);

    // 外部 lineIdx 变化时同步到播放器 seek
    useEffect(() => {
        if (!clip || lineIdx < 0 || sentences.length === 0) {
            return;
        }

        if (lineIdx >= sentences.length) {
            const safeIndex = sentences.length - 1;
            if (safeIndex >= 0) {
                onLineIdxChange(safeIndex);
            }
            return;
        }

        const targetSentence = sentences[lineIdx];
        if (!targetSentence) {
            return;
        }

        const current = currentSentenceRef.current;
        const isSameSentence =
            current &&
            current.index === targetSentence.index &&
            current.fileHash === targetSentence.fileHash;

        if (isSameSentence) {
            return;
        }

        if (!playerReadyRef.current) {
            queuePendingTarget(targetSentence);
            return;
        }

        pendingHighlightRef.current = {
            fileHash: targetSentence.fileHash,
            index: targetSentence.index,
        };
        seekToTarget({ time: targetSentence.start, target: targetSentence });
    }, [clip, lineIdx, sentences, onLineIdxChange, queuePendingTarget, seekToTarget]);

    // 播放器自然推进导致 currentSentence 变化时回写 lineIdx
    useEffect(() => {
        if (currentSentence && sentences.length > 0) {
            const pendingGuard = pendingHighlightRef.current;
            if (pendingGuard) {
                const matchesTarget =
                    pendingGuard.index === currentSentence.index &&
                    pendingGuard.fileHash === currentSentence.fileHash;
                if (!matchesTarget) {
                    return;
                }
                pendingHighlightRef.current = null;
            }

            const currentIndex = sentences.findIndex((s) =>
                s.index === currentSentence.index && s.fileHash === currentSentence.fileHash,
            );
            if (currentIndex !== lineIdx && currentIndex >= 0) {
                onLineIdxChange(currentIndex);
            }
        }
    }, [currentSentence, sentences, lineIdx, onLineIdxChange]);

    const mainSentenceIndex = useMemo(() => {
        if (!clip || clip.clipContent.length === 0) return 0;
        const idx = clip.clipContent.findIndex((line) => line.isClip);
        return idx >= 0 ? idx : 0;
    }, [clip]);

    /**
     * 跳转到指定字幕行并设定循环模式。
     */
    const jumpToLine = useCallback((idx: number, singleLineLoop: boolean) => {
        const targetSentence = sentences[idx];
        if (!targetSentence) return;

        setSingleRepeat(singleLineLoop);
        pendingHighlightRef.current = {
            fileHash: targetSentence.fileHash,
            index: targetSentence.index,
        };
        onUserPlayStateChange?.(true);
        seekToTarget({ time: targetSentence.start, target: targetSentence, play: true });
        onLineIdxChange(idx);
    }, [sentences, setSingleRepeat, onUserPlayStateChange, seekToTarget, onLineIdxChange]);

    /**
     * 播放鼠标选中的字幕行：目标句回归单句循环，上下文句进入整段循环。
     */
    const handlePickLine = useCallback((idx: number) => {
        jumpToLine(idx, idx === mainSentenceIndex);
    }, [jumpToLine, mainSentenceIndex]);

    /**
     * 点击状态胶囊在单句循环与整段循环之间切换。
     */
    const handleToggleLoopMode = useCallback(() => {
        if (singleRepeat) {
            setSingleRepeat(false);
            if (!playing) {
                onUserPlayStateChange?.(true);
                play();
            }
            return;
        }
        handlePickLine(mainSentenceIndex);
    }, [singleRepeat, setSingleRepeat, playing, onUserPlayStateChange, play, handlePickLine, mainSentenceIndex]);

    const handlePrevSentenceShortcut = useCallback(() => {
        if (sentences.length === 0) return;
        const currentIdx = Math.max(0, Math.min(lineIdxRef.current, sentences.length - 1));
        const targetIdx = currentIdx > 0 ? currentIdx - 1 : sentences.length - 1;
        jumpToLine(targetIdx, false);
    }, [sentences.length, jumpToLine]);

    const handleNextSentenceShortcut = useCallback(() => {
        if (sentences.length === 0) return;
        const currentIdx = Math.max(0, Math.min(lineIdxRef.current, sentences.length - 1));
        const targetIdx = currentIdx < sentences.length - 1 ? currentIdx + 1 : 0;
        jumpToLine(targetIdx, false);
    }, [sentences.length, jumpToLine]);

    const handlePlayPauseShortcut = useCallback(() => {
        const nextPlaying = !usePlayer.getState().playing;
        onUserPlayStateChange?.(nextPlaying);
        togglePlay();
    }, [onUserPlayStateChange, togglePlay]);

    const handleRepeatSentenceShortcut = useCallback(() => {
        onUserPlayStateChange?.(true);
        repeatCurrent({ loop: false });
    }, [onUserPlayStateChange, repeatCurrent]);

    const handlePassThroughShortcut = useCallback(() => {
        playerActions.toggleLoopPassThrough();
    }, []);

    /**
     * 视频播完末尾时的循环处理：单句模式重播当前句，整段模式回到首句循环当前片段。
     */
    const handlePlayerEnded = useCallback(() => {
        if (usePlayer.getState().singleRepeat) {
            repeatCurrent({ loop: true });
            return;
        }
        const first = sentences[0];
        if (!first) return;
        pendingHighlightRef.current = {
            fileHash: first.fileHash,
            index: first.index,
        };
        seekToTarget({ time: first.start, target: first, play: true });
        onLineIdxChange(0);
    }, [repeatCurrent, sentences, seekToTarget, onLineIdxChange]);

    const activeClipStructs = clip ? (structsByClipKey[clip.key] ?? null) : null;
    const initialIndex = currentSentence && sentences.length > 0
        ? sentences.findIndex((s) => s.index === currentSentence.index && s.fileHash === currentSentence.fileHash)
        : lineIdx >= 0 ? lineIdx : 0;
    const activeLineIndex = Math.max(0, lineIdx >= 0 ? lineIdx : initialIndex);

    /**
     * 构造指定字幕行对应的 Sentence（附带句法分词结构，用于交互式查词）。
     */
    const getSentenceForLine = useCallback((idx: number): Sentence | null => {
        if (!clip) return null;
        const line = clip.clipContent[idx];
        if (!line) return null;
        const baseSentence = sentences[idx]
            ?? clipLinesToSentences([line], clip.videoPath, clip.key)[0];
        const parsedStruct = activeClipStructs?.[idx];
        return parsedStruct ? { ...baseSentence, struct: parsedStruct } : baseSentence;
    }, [clip, sentences, activeClipStructs]);

    return {
        playing,
        singleRepeat,
        activeLineIndex,
        togglePlay,
        handlePlayerReady,
        handlePlayerEnded,
        handlePickLine,
        handleToggleLoopMode,
        handlePlayPauseShortcut,
        handlePrevSentenceShortcut,
        handleNextSentenceShortcut,
        handleRepeatSentenceShortcut,
        handlePassThroughShortcut,
        getSentenceForLine,
    };
}
