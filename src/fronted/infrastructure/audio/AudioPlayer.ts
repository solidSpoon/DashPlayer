import { backendClient } from '@/fronted/infrastructure/electron/backendClient';
import type { Nullable } from '@/common/types/Types';
import { TypeGuards } from '@/common/utils/TypeGuards';
import { getRendererLogger } from '@/fronted/log/simple-logger';

let player: HTMLAudioElement | null = null;

/** 播放音频，可在自然结束后接播例句。新的播放请求会打断当前试听。 */
export const playAudioUrl = async (audioUrl: Nullable<string>, nextUrl?: string) => {
    if (TypeGuards.isNull(audioUrl)) {
        return;
    }
    player?.pause();
    getRendererLogger('AudioPlayer').debug('play audio url', { audioUrl });
    const current = new Audio(audioUrl);
    player = current;
    current.volume = 0.5;
    if (nextUrl) {
        current.addEventListener('ended', () => {
            // 停顿期间如果用户重新试听，不再播放上一次的例句。
            window.setTimeout(() => {
                if (player !== current) return;
                void playAudioUrl(nextUrl).catch(error => {
                    getRendererLogger('AudioPlayer').warn('sentence preview failed', { error });
                });
            }, 250);
        }, { once: true });
    }
    await current.play();
};

/** 每次向主进程请求当前音色的音频，空文本无需合成。 */
export const getTtsUrl = async (text: string) => {
    if (!text.trim()) return;
    return backendClient.call('ai-func/tts', text.trim());
};
