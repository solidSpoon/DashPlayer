import { backendClient } from '@/fronted/infrastructure/electron/backendClient';
import type { Nullable } from '@/common/types/Types';
import { TypeGuards } from '@/common/utils/TypeGuards';
import { getRendererLogger } from '@/fronted/log/simple-logger';

let player: HTMLAudioElement | null = null;

export const playAudioUrl = async (audioUrl: Nullable<string>) => {
    if (TypeGuards.isNull(audioUrl)) {
        return;
    }
    player?.pause();
    getRendererLogger('AudioPlayer').debug('play audio url', { audioUrl });
    player = new Audio(audioUrl);
    player.volume = 0.5;
    await player.play();
};

/** 每次向主进程请求当前音色的音频，空文本无需合成。 */
export const getTtsUrl = async (text: string) => {
    if (!text.trim()) return;
    return backendClient.call('ai-func/tts', text.trim());
};
