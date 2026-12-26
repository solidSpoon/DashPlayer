import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Loader2, Volume2 } from 'lucide-react';
import { Button } from '@/fronted/components/ui/button';
import { getTtsUrl, playAudioUrl } from '@/fronted/infrastructure/audio/AudioPlayer';
import useSetting from '../settingsStore';
import { SettingRow } from './form';

/** 音色随选择立即保存，离线发音资源就绪后才可试听。 */
export function ReadingVoiceSetting({ ready }: { ready: boolean }) {
    const { t } = useTranslation('settings');
    const voice = useSetting(state => state.setting('player.ttsVoice'));
    const saveSetting = useSetting(state => state.setSetting);
    const [previewing, setPreviewing] = useState(false);

    /** 单词与例句分别合成并独立缓存，两段就绪后按顺序试听。 */
    const preview = async () => {
        setPreviewing(true);
        try {
            const word = await getTtsUrl('comfortable');
            const sentence = await getTtsUrl('This chair is surprisingly comfortable.');
            await playAudioUrl(word, sentence);
        } finally {
            setPreviewing(false);
        }
    };

    return (
        <SettingRow
            title={t('resources.preference.voice')}
            description={t(ready ? 'resources.preference.voiceDesc' : 'resources.preference.needDownload')}
            icon={Volume2}
        >
            <div role="group" aria-label={t('resources.preference.voice')} className="flex rounded-lg bg-foreground/5 p-0.5">
                {(['otis', 'eleanor'] as const).map(value => (
                    <Button key={value} type="button" variant="ghost" size="sm"
                        className="h-7 px-3 aria-pressed:bg-background aria-pressed:shadow-sm"
                        aria-pressed={voice === value} disabled={previewing}
                        onClick={() => void saveSetting('player.ttsVoice', value).catch(error => toast.error(String(error)))}>
                        {t(value === 'otis' ? 'resources.preference.male' : 'resources.preference.female')}
                    </Button>
                ))}
            </div>
            <Button type="button" size="sm" variant="outline" disabled={!ready || previewing}
                onClick={() => void preview().catch(error => toast.error(String(error)))}>
                {previewing ? <Loader2 className="size-4 animate-spin" /> : <Volume2 className="size-4" />}
                {t('resources.preference.preview')}
            </Button>
        </SettingRow>
    );
}
