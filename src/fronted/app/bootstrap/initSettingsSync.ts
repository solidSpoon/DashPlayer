import { backendClient } from '@/fronted/infrastructure/electron/backendClient';
import { rendererEvents } from '@/fronted/infrastructure/electron/rendererEvents';
import useSetting from '@/fronted/features/settings/settingsStore';
import useTranslation from '@/fronted/features/player/translationStore';
import { applyRemotePlaybackPresetsJson } from '@/fronted/features/player/trainingStore';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import toast from 'react-hot-toast';
import i18n from '@/fronted/i18n';
import type {
    RuntimeSettingKey,
    RuntimeSettingsSnapshot,
} from '@/common/contracts/runtime-settings';

/** 字幕翻译引擎的合法取值，需与后端 `providers.subtitleTranslation` 枚举保持一致。 */
const SUBTITLE_ENGINE_VALUES = ['openai', 'local', 'local-mt', 'tencent', 'none'] as const;
type SubtitleEngine = (typeof SUBTITLE_ENGINE_VALUES)[number];

/**
 * 判断设置值是否为合法的字幕翻译引擎。
 *
 * @param value 待检查的设置值。
 * @returns 属于合法引擎枚举时返回 `true`。
 */
function isSubtitleEngine(value: string): value is SubtitleEngine {
    return (SUBTITLE_ENGINE_VALUES as readonly string[]).includes(value);
}

let cleanupFn: (() => void) | null = null;

/**
 * 初始化运行时设置快照和设置变化监听。
 *
 * @returns 清理设置监听并重置初始化状态的函数。
 */
export function initSettingsSync(): () => void {
    const logger = getRendererLogger('SettingsSync');

    if (cleanupFn) {
        logger.warn('settings sync already initialized');
        return cleanupFn;
    }

    backendClient.call('settings/runtime/detail').then((snapshot: RuntimeSettingsSnapshot) => {
        useSetting.getState().initialize(snapshot);
        const subtitleProvider = snapshot['providers.subtitleTranslation'];
        const subtitleMode = snapshot['features.openai.subtitleTranslationMode'];
        // 存储值非法（常见于多分支开发后枚举残留）时不抛错中断：
        // 其余设置已初始化完成，这里显式提示用户去设置页重新选择并保存。
        if (!isSubtitleEngine(subtitleProvider)) {
            toast.error(i18n.t('settings:runtime.subtitleEngineInvalid', { value: subtitleProvider }));
            logger.error('invalid subtitle translation provider', { value: subtitleProvider });
            return;
        }
        if (subtitleMode !== 'zh' && subtitleMode !== 'simple_en' && subtitleMode !== 'custom') {
            toast.error(i18n.t('settings:runtime.subtitleModeInvalid', { value: subtitleMode }));
            logger.error('invalid OpenAI subtitle translation mode', { value: subtitleMode });
            return;
        }
        useTranslation.getState().initializeRuntimeSettings(subtitleProvider, subtitleMode);
    }).catch((error) => {
        logger.error('failed to sync runtime settings', { error });
    });

    const unsubscribe = rendererEvents.onStoreUpdate((key: RuntimeSettingKey, value: string) => {
        const oldValue = useSetting.getState().values.get(key);
        if (oldValue !== value) {
            useSetting.getState().setLocalSetting(key, value);
        }

        if (key === 'providers.subtitleTranslation') {
            if (!isSubtitleEngine(value)) {
                logger.error('invalid subtitle translation provider', {value});
                return;
            }
            useTranslation.getState().setEngine(value);
        }

        if (key === 'features.openai.subtitleTranslationMode') {
            if (value !== 'zh' && value !== 'simple_en' && value !== 'custom') {
                logger.error('invalid OpenAI subtitle translation mode', {value});
                return;
            }
            useTranslation.getState().setOpenAiMode(value);
        }

        if (key === 'player.playbackModePresets') {
            applyRemotePlaybackPresetsJson(value);
        }
    });

    cleanupFn = () => {
        unsubscribe();
        cleanupFn = null;
        logger.info('settings sync stopped');
    };

    logger.info('settings sync started');
    return cleanupFn;
}
